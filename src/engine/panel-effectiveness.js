// @ts-nocheck
// ── Panel effectiveness scorecard (owner request via The Pass decision card, dispatched
// 2026-12-04 strategic review item 2 — "Panel effectiveness scorecard," the owner's own
// UX-coherence ask from months earlier, never started — built 2026-12-10) ─────────────────────
// Turns the separate usage signals panel-usage.js already computes (buildPanelSummary) plus
// panel-registry.js's own metadata (kind/section/route) into ONE classification per panel —
// "is this panel pulling its weight, or is it dead weight." Deliberately NOT a fabricated
// numeric score: a single 0-100 number implies a precision this data can't support, especially
// this early. Classifies into named buckets instead, each carrying the concrete, named signal(s)
// that produced it — never a bare label with no reason attached.
//
// MEASURED BEFORE BUILDING ANYTHING (standing "measure it, don't reason about it" rule):
// `app_panel_sessions` had EXACTLY ZERO rows in production when this was written (2026-12-10,
// live service-role read: `content-range: */0`, body `[]` — calibrated three ways against the
// SAME credential/recipe: `app_access_log` returned real rows (`content-range: 0-0/925`), and a
// deliberately-wrong column on `app_panel_sessions` itself returned `42703`, not `*/0` — so the
// zero is this table's real current state, not a broken read or a wrong credential). The table
// only went live in v6.045, merged hours before this file was written. See
// memory/finding-panel-effectiveness-scorecard-2026-12-10.md for the full measurement.
//
// So every panel classifies as `insufficient-data` TODAY — that is the correct, honest output of
// this engine right now, not a bug to work around by loosening the threshold. It is written so
// that as real sessions accumulate (the instrumentation is already live and broad —
// src/lib/panel-tracking.js, wired generically for 98 of 148 registry ids via `routePanel`, plus
// explicit wiring on the 3 modal-driven panels that had it already), real scores populate with
// zero further schema or engine change. Do not manufacture a confident-looking verdict from
// near-zero data by lowering `MIN_SESSIONS_FOR_SCORE` to make today's output look less empty.
//
// Deliberately excluded, same as panel-usage.js and for the same reason (CLAUDE.md's own
// standing warning, and the owner's own declined ask when this telemetry was first scoped —
// memory/project-access-log.md): correlating usage with store performance to imply causation.
// This file never reads a sales/labor/P&L row, and never will.
import { buildPanelSummary } from './panel-usage.js';

// Below this many ALL-TIME recorded sessions, no classification is attempted — not "low usage,"
// literally "not enough signal to say anything responsible." 10 is a first-cut floor, not a
// measured constant: high enough that a couple of curious clicks (the owner himself testing the
// feature) can't produce a confident-looking verdict, low enough that a real but lightly-used
// admin panel (Security, Settings) clears it within weeks rather than never. Revisit once real
// volume exists to check whether 10 was too strict or too loose — this is exactly the kind of
// threshold CLAUDE.md's Dev Rules ask be named as a judgment call, not quietly assumed settled.
export const MIN_SESSIONS_FOR_SCORE = 10;

// A panel whose bounce rate clears this is flagged regardless of its other numbers. A genuinely
// useful panel can have occasional bounces; a third or more of ALL visits ending under 5s points
// at a naming/expectation mismatch (wrong-click traffic), not real use.
export const HIGH_BOUNCE_RATE = 0.30;

// active seconds ÷ (active + idle) seconds — hidden/backgrounded time is excluded entirely from
// this ratio's denominator, same reasoning panel-tracking.js already documents for keeping
// hidden_seconds out of both active and idle: a backgrounded tab says nothing about engagement
// either way, so folding it in would dilute this ratio in a direction nobody could interpret.
// Below this threshold, most of the VISIBLE time on screen was idle, not real interaction.
export const LOW_ACTIVE_RATIO = 0.25;

function engagementRatio(e) {
  const visible = e.activeSeconds + e.idleSeconds;
  // null (not 0) when there's no visible time to measure at all — "unknown," not "zero
  // engagement." A panel with sessions that are ALL hidden-time (e.g. a tab backgrounded the
  // instant it opened) shouldn't read as having bad engagement; it has no engagement data.
  return visible > 0 ? e.activeSeconds / visible : null;
}

// Classifies one buildPanelSummary() entry (or an array of them, see buildPanelEffectiveness
// below). Adds:
//   status            'insufficient-data' | 'healthy' | 'attention' | 'dead-weight'
//   reasons           short, concrete strings naming exactly which measured signal(s) drove the
//                     status — a reviewer never sees a status with no explanation attached.
//   bounceRate        bounceCount / sessionCount, or null if sessionCount is 0.
//   engagementRatio   see engagementRatio() above; null if there's no visible time recorded.
export function classifyPanelEffectiveness(entry, opts = {}) {
  const minSessions = opts.minSessionsForScore ?? MIN_SESSIONS_FOR_SCORE;
  const bounceRate = entry.sessionCount > 0 ? entry.bounceCount / entry.sessionCount : null;
  const ratio = engagementRatio(entry);

  if (entry.sessionCount < minSessions) {
    return {
      ...entry, status: 'insufficient-data', bounceRate, engagementRatio: ratio,
      reasons: [entry.sessionCount === 0
        ? 'zero recorded sessions'
        : `only ${entry.sessionCount} recorded session${entry.sessionCount === 1 ? '' : 's'} (need ${minSessions}+ to classify)`],
    };
  }

  const reasons = [];
  if (entry.neverOpenedRecently) reasons.push(`not viewed recently despite ${entry.sessionCount} lifetime sessions`);
  if (bounceRate != null && bounceRate >= HIGH_BOUNCE_RATE) reasons.push(`${Math.round(bounceRate * 100)}% of visits are bounces (<5s)`);
  if (ratio != null && ratio < LOW_ACTIVE_RATIO) reasons.push(`${Math.round(ratio * 100)}% active of visible time (mostly idle while open)`);

  // A promoted, live surface (kind:'nav' — a real sidebar entry, or 'hub-tab' — reachable from a
  // hub) that nobody has opened recently is the clearest "dead weight" reading of the owner's own
  // framing: it is SHOWN, reachable, and unused — not merely under-engaged while open.
  const isLiveSurface = entry.kind === 'nav' || entry.kind === 'hub-tab';
  let status;
  if (reasons.length === 0) status = 'healthy';
  else if (isLiveSurface && entry.neverOpenedRecently) status = 'dead-weight';
  else status = 'attention';

  return { ...entry, status, bounceRate, engagementRatio: ratio, reasons };
}

// sessions -> every registry panel (buildPanelSummary's own cross-join), each classified.
export function buildPanelEffectiveness(sessions, opts = {}) {
  return buildPanelSummary(sessions, opts).map(e => classifyPanelEffectiveness(e, opts));
}

// Status counts, for a one-line banner — "X of Y panels have enough data to score yet."
export function buildEffectivenessOverview(effectivenessRows) {
  const counts = { total: effectivenessRows.length, 'insufficient-data': 0, healthy: 0, attention: 0, 'dead-weight': 0 };
  for (const r of effectivenessRows) counts[r.status] = (counts[r.status] || 0) + 1;
  return counts;
}
