// @ts-nocheck
// Pre-Warn -- The Huddle Phase 2 (task #125/#128 §3, memory/plan-huddle-phase2-2026-11-08.md).
// Owner decision card dec-huddle-phase2-2026-12-05: Q1 "build Pre-Warn's pattern-detection half
// now, inside Memory-powered notes, even without push delivery" -- 1, Yes. Q2 (a stated
// confidence threshold, or should Mise propose one) -- 2, "Propose one," grounded in Signals'
// existing Scanner effect-size/FDR guardrails (src/engine/correlation-stats.js /
// src/engine/signal-registry.js), not a guessed round number.
//
// Full reasoning for every constant below: memory/plan-huddle-pre-warn-relay-2026-12-10.md.
// Short version -- Pre-Warn asks a genuinely different statistical question than Scanner's own
// continuous metric-pair correlations (two continuous series moving together) but the SAME
// underlying problem shape: many candidate patterns get tested at once (every store × flag
// headline this scope has ever logged), so a guardrail against both (a) a trivially small
// effect and (b) false discovery from running many tests is exactly as necessary here as it is
// in Scanner -- so this file reuses Scanner's own two numbers verbatim (SCANNER_DEFAULT_MIN_ABS_R
// repurposed as a minimum same-weekday rate LIFT rather than a minimum |r|, SCANNER_DEFAULT_ALPHA
// unchanged) and Scanner's own benjaminiHochberg() function directly, rather than inventing a
// parallel set of numbers for a sibling problem.
//
// Pre-Warn has no backlog of historical daily flag data to mine on day one -- the broader,
// generic "trailing window of the same weekday's last N occurrences" Section 1 of the Phase 2
// scoping doc describes was never built beyond count-cycle's own narrower Memory/Save (classStreak/
// classSave in count-cycle.js, scoped to inventory-count coverage only). So this module starts a
// real, durable per-scope flag history NOW (recorded once per real Huddle generate() click, same
// "click-to-generate" cadence the rest of this feature already uses) and detects patterns only
// once enough of it has accrued -- never backfilling or inventing a streak from data that was
// never actually observed. Early on, PRE_WARN_MIN_SAMPLE will simply not be met for most stores,
// which is the honest, correct behavior, not a bug to work around.

import { benjaminiHochberg, SCANNER_DEFAULT_MIN_ABS_R, SCANNER_DEFAULT_ALPHA } from './correlation-stats.js';
import { dowOf, dKey } from '../utils/date.js';
import { WEEKDAY_NAMES } from './weekly-cadence.js';

// The per-scope rolling flag-history cache key (user_settings), separate from the per-DAY
// narrative cache (huddleStorageKey) -- this one key accumulates across many days, trimmed by
// FLAG_HISTORY_MAX_DAYS below, rather than being re-keyed per day.
export function huddleFlagHistoryKey(scopeKey) {
  return 'huddle_flag_history_' + scopeKey;
}

export const FLAG_HISTORY_MAX_DAYS = 90;

// Reused verbatim from Scanner (src/engine/correlation-stats.js) -- see this file's header.
// minSample is Pre-Warn's own number, not Scanner's: Scanner requires n>=5 real daily data
// points for a Pearson r to mean anything (pearson()'s own floor). A same-weekday sample here
// accrues roughly 7x slower than a daily metric pair (one data point per week, not per day, and
// only on days someone actually clicked "Huddle"), so demanding Scanner's own n>=5 would push a
// genuinely real, severe pattern out past a month before Pre-Warn could EVER fire for it. 4 is
// deliberately only one below Scanner's floor, not loosened further: for a realistic exception-
// type flag (a flag that by its nature fires on a minority of days, not most of them -- the
// baseline rates every real flag in this app's own MORNING_RULES describes), an exact binomial
// tail test at n=4 still has real discriminating power at alpha=0.05 (e.g. baseline 15%: a
// 4-of-4 streak has p=0.15^4≈0.0005). It would NOT have power against a baseline near 50% --
// that's an explicit, stated limitation, not a hidden one; see the memory doc.
export const PRE_WARN_MIN_SAMPLE = 4;
export const PRE_WARN_MIN_EFFECT = SCANNER_DEFAULT_MIN_ABS_R; // 0.35 -- same guardrail, reused.
export const PRE_WARN_ALPHA = SCANNER_DEFAULT_ALPHA; // 0.05 -- same guardrail, reused.

/**
 * One compact day-record from today's real {loc,name,severity,flags} snapshot (the SAME shape
 * buildHuddleFacts() itself already consumes) -- only genuinely flagged (RED/AMBER) stores,
 * headline-only (never the detail/action text, which can reword run to run even for "the same"
 * underlying flag), deduped and capped at 3 headlines/store so one noisy store can't blow up the
 * log. This is the ONLY place Pre-Warn ever looks at "today" directly -- everything else in this
 * file works off the accumulated history.
 */
export function snapshotFlagsForHistory(stores, dateKey) {
  const items = [];
  for (const s of (stores || [])) {
    if (!s || (s.severity !== 'RED' && s.severity !== 'AMBER')) continue;
    const heads = [...new Set((s.flags || []).map(f => f?.headline).filter(Boolean))].slice(0, 3);
    for (const headline of heads) items.push({ loc: s.loc, store: s.name, headline });
  }
  return { date: dateKey, weekday: dowOf(dateKey + 'T00:00:00'), items };
}

/**
 * Append today's snapshot to a rolling per-scope history. Pure -- dedupes by date (a same-day
 * "↻ Redo" click replaces, never duplicates, that day's record) and trims to the most recent
 * `maxDays` entries. The caller owns persistence (loadUserSetting/saveUserSetting, same as every
 * other per-user cache in this feature).
 */
export function appendFlagHistory(history, snapshot, { maxDays = FLAG_HISTORY_MAX_DAYS } = {}) {
  if (!snapshot || !snapshot.date) return history || [];
  const byDate = new Map((history || []).filter(d => d && d.date).map(d => [d.date, d]));
  byDate.set(snapshot.date, snapshot);
  return [...byDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-maxDays);
}

// Exact one-sided binomial tail probability P(X >= k | n, p), via the standard forward
// recurrence (no factorials, no overflow risk at the small n this module ever sees). n is
// bounded by FLAG_HISTORY_MAX_DAYS/7 in practice (at most ~13 same-weekday samples), but this is
// correct for any n.
function binomialTailP(k, n, p) {
  if (n <= 0) return null;
  if (p <= 0) return k > 0 ? 0 : 1;
  if (p >= 1) return 1;
  let pmf = Math.pow(1 - p, n); // P(X=0)
  let tail = k <= 0 ? pmf : 0;
  for (let i = 1; i <= n; i++) {
    pmf = pmf * ((n - i + 1) / i) * (p / (1 - p));
    if (i >= k) tail += pmf;
  }
  return Math.max(0, Math.min(1, tail));
}

/**
 * Real recurring-pattern candidates for TODAY's weekday, from a scope's own rolling flag
 * history. For every (loc, headline) pair this scope has ever logged, with at least
 * `minSample` recorded occurrences ON today's weekday, tests whether today's weekday flags that
 * pair MORE than its own baseline rate across every recorded day (any weekday) -- an exact
 * one-sided binomial tail test -- then runs Benjamini-Hochberg FDR across the FULL set of pairs
 * actually tested this scan (the real search space, matching Scanner's own convention of
 * correcting against everything tested, not just what gets shown).
 *
 * A candidate FIRES only when it clears BOTH the effect-size floor AND survives FDR -- the same
 * AND (never OR) Scanner's own "✓ confirmed" badge requires (signals.js: `c.effectOk &&
 * c.fdrSig`) -- deliberately the more conservative reading, since a noisy Pre-Warn is exactly
 * the failure mode the owner's own open design question named ("a Pre-Warn that fires on a
 * 2-in-a-row pattern will be noisy").
 *
 * Today's own not-yet-appended-for-real-outcome entry (if present in `history`, e.g. a same-day
 * "↻ Redo") is always excluded from the test -- Pre-Warn warns about today, so today can never
 * also be one of its own data points.
 */
export function preWarnCandidates(history, {
  today = null, minSample = PRE_WARN_MIN_SAMPLE, minEffect = PRE_WARN_MIN_EFFECT, alpha = PRE_WARN_ALPHA,
} = {}) {
  const todayKey = today || dKey(new Date());
  const todayWeekday = dowOf(todayKey + 'T00:00:00');
  const days = (history || []).filter(d => d && d.date && d.date !== todayKey);
  if (!days.length) return [];

  // Pass 1 -- every (loc, headline) pair ever seen on any day, so its baseline rate is measured
  // against every day this scope has history for, not just the days it happened to fire.
  const series = new Map();
  for (const d of days) {
    for (const it of (d.items || [])) {
      const key = it.loc + '|' + it.headline;
      if (!series.has(key)) series.set(key, { loc: it.loc, store: it.store, headline: it.headline, allN: 0, allK: 0, wdN: 0, wdK: 0 });
    }
  }
  if (!series.size) return [];

  // Pass 2 -- tally every day as a trial (present -> hit, absent -> miss) for every known pair.
  for (const d of days) {
    const present = new Set((d.items || []).map(it => it.loc + '|' + it.headline));
    for (const [key, s] of series) {
      s.allN++;
      if (present.has(key)) s.allK++;
      if (d.weekday === todayWeekday) {
        s.wdN++;
        if (present.has(key)) s.wdK++;
      }
    }
  }

  const candidates = [];
  for (const s of series.values()) {
    if (s.wdN < minSample) continue;
    const baseline = s.allN > 0 ? s.allK / s.allN : 0;
    const rate = s.wdK / s.wdN;
    const effect = rate - baseline;
    const p = binomialTailP(s.wdK, s.wdN, baseline > 0 ? baseline : 0.0001);
    candidates.push({
      loc: s.loc, store: s.store, headline: s.headline, weekday: todayWeekday,
      weekdayName: WEEKDAY_NAMES[todayWeekday], n: s.wdN, k: s.wdK, rate, baseline, effect, p,
    });
  }
  benjaminiHochberg(candidates, alpha);
  return candidates
    .filter(c => c.effect >= minEffect && c.fdrSig)
    .sort((a, b) => b.effect - a.effect);
}

/**
 * Shapes preWarnCandidates() output into ready-to-read facts for buildHuddleFacts() -- a plain,
 * pre-computed sentence per candidate (never leaving the model to do its own arithmetic on the
 * raw numbers, same "never invent a number" guardrail every other huddle fact already follows),
 * capped at `cap` so a scope with several real patterns doesn't crowd out the model's single
 * most urgent flag for today.
 */
export function preWarnFactsFor(candidates, { cap = 2 } = {}) {
  return (candidates || []).slice(0, cap).map(c => ({
    store: c.store, headline: c.headline, weekdayName: c.weekdayName,
    note: `${c.store} has been flagged for "${c.headline}" on ${c.k} of the last ${c.n} `
      + `${c.weekdayName}s (today is ${c.weekdayName}) -- that's ${Math.round(c.rate * 100)}% of `
      + `${c.weekdayName}s vs. ${Math.round(c.baseline * 100)}% overall.`,
  }));
}
