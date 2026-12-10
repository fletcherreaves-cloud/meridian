// scripts/lib/bundle-size-history.mjs — lightweight append-only log of the eager-payload gzip
// total over time, read by the Weekly Platform Digest (memory/project-weekly-platform-digest.md).
//
// WHY A FLAT COMMITTED FILE: check-bundle-budget.mjs already measures and gates this number on
// every build, but only ever prints the CURRENT value — there has never been any history of it,
// so a chunk creeping 5-10 KB a week toward the 850 KB budget is invisible until a PR suddenly
// trips the gate. A full table/dashboard would be over-engineering a "is the trend going the
// wrong direction" check (the ask this exists to answer) — one JSON object per line, appended
// once a week by the digest workflow itself (scripts/record-bundle-size.mjs), committed under
// memory/ so a bot-only commit never spends a Vercel deployment (vercel.json's `ignoreCommand`
// skips production builds for a commit touching only memory/*.md and memory/*).
//
// One line per weekly run, NOT one per build/PR — this file is written by the weekly digest
// workflow only, never by check-bundle-budget.mjs's own per-build CI gate. Keeping that gate
// completely untouched avoids widening blast radius on the one script that fails every PR's build
// if it regresses.
import { readFileSync, appendFileSync, existsSync } from 'fs';

/** Reads every entry, oldest first. Missing file (first run ever) → []. A malformed line is
 *  skipped rather than throwing — a half-written line from an interrupted CI run shouldn't take
 *  down a read of everything else that already landed. */
export function readBundleSizeHistory(path) {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  const out = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { out.push(JSON.parse(trimmed)); } catch { /* skip malformed line */ }
  }
  return out;
}

/** Appends one entry as its own JSON line. Creates the file if it doesn't exist yet. */
export function appendBundleSizeEntry(path, entry) {
  appendFileSync(path, JSON.stringify(entry) + '\n', 'utf8');
}

// Starting heuristics, not a live-measured threshold (CLAUDE.md's standing rule against
// inventing numbers without measurement applies to a THRESHOLD being treated as settled fact —
// this one is explicitly labeled a first-pass default, same posture scheduled-pull-watchdog.mjs's
// own GRACE_HOURS comment takes: "a reasoned default... recalibrate once this watchdog has
// accumulated real detections to compare against"). Recalibrate once the log has enough real
// weeks to show what a normal week-to-week swing actually looks like.
export const DEFAULT_WARN_HEADROOM_KB = 100; // ~12% of an 850 KB budget
export const DEFAULT_CRIT_HEADROOM_KB = 50;  // ~6%
export const DEFAULT_CREEP_WARN_KB = 15;     // growth since the earliest entry in the read window that's worth flagging on its own, even with healthy headroom

/**
 * Pure summarizer — no I/O. `history` is oldest-first (readBundleSizeHistory's own order).
 * Returns null when there's nothing to summarize yet (first-ever run). `severity` is
 * 'ok' | 'warn' | 'crit', driven by whichever is worse: how close the LATEST reading is to its
 * own budget, or how much it has grown since the earliest reading in the window.
 */
export function summarizeBundleTrend(history, {
  warnHeadroomKB = DEFAULT_WARN_HEADROOM_KB,
  critHeadroomKB = DEFAULT_CRIT_HEADROOM_KB,
  creepWarnKB = DEFAULT_CREEP_WARN_KB,
} = {}) {
  if (!history.length) return null;
  const latest = history[history.length - 1];
  const earliest = history[0];
  const budgetKB = latest.budgetKB;
  const headroomKB = budgetKB != null ? budgetKB - latest.eagerKB : null;
  const deltaKB = latest.eagerKB - earliest.eagerKB;

  let severity = 'ok';
  if (headroomKB != null && headroomKB <= critHeadroomKB) severity = 'crit';
  else if ((headroomKB != null && headroomKB < warnHeadroomKB) || deltaKB >= creepWarnKB) severity = 'warn';

  return { latest, earliest, headroomKB, deltaKB, entryCount: history.length, severity };
}
