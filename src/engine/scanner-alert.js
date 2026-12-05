// @ts-nocheck
// ── Scanner Pulse — "push" the auto-correlation Scanner's own findings (owner request,
// 2026-12-05: "Turn the Scanner from pull to push") ──────────────────────────────────────────────
//
// The Scanner (signal-registry.js's scanAllPairs, surfaced in the Signals panel's 🔎 Scanner tab)
// already finds every metric pair that clears an effect-size floor (|r| >= 0.35) AND survives
// Benjamini–Hochberg FDR correction — the two guardrails CLAUDE.md's Signals row documents. It is
// real, it is good, and nobody sees it unless they open Signals and click "Run scan." This module
// does NOT re-derive "is this unusual" — it reuses scanAllPairs' own results (and its own
// `fdrSig` flag) verbatim and answers a DIFFERENT, narrower question: of what the Scanner already
// confirms, what's CHANGED since the last time this device checked? A relationship the Scanner has
// shown as significant for months isn't "something unusual happening right now" — it's already-
// known background, and alerting on it every session would be exactly the "number nobody acts on"
// CLAUDE.md's UI-voice rule warns against. Only two things count as "right now":
//
//   - NEWLY confirmed: a pair that clears BOTH guardrails today but did not survive FDR correction
//     on this device's last baseline (a real relationship emerging, or newly detectable).
//   - SHIFTED: a pair confirmed both times, whose Pearson r moved by at least
//     SCANNER_PULSE_SHIFT_THRESHOLD since the last baseline — the strength of an already-known
//     relationship meaningfully changed, not just noisy day-to-day wobble.
//
// SCANNER_PULSE_SHIFT_THRESHOLD reuses the same 0.15 cutoff shouldRetire() (signal-registry.js)
// already uses to decide whether a correlation is "still meaningfully present" — not a new,
// independently-tuned number for this one surface.
//
// Pure, no network, no React — mirrors movers-alert.js's shape exactly (evaluate → pure content
// builder), the module this one is modeled on task-for-task: both are a thin, testable decision
// layer in front of an existing, unmodified measurement (there, evaluateMoversAlert() in front of
// a pre-computed YoY series; here, diffScannerPulse() in front of scanAllPairs()'s own output).
// The one-time "no baseline yet" case deliberately returns nothing to alert on (establishing a
// baseline silently) rather than reporting every one of a first day's confirmed pairs as "new" —
// a district's data has dozens of real, already-known relationships; a wall of them on day one
// would be noise, not a finding, and look nothing like what a Scanner user watching it already
// knows.
//
// See memory/finding-scanner-pulse-2026-12-05.md for what this reuses vs. builds, and the explicit
// open questions (true device push, RBAC-scoped `app_notifications` wiring) left for the owner.

export const SCANNER_PULSE_SHIFT_THRESHOLD = 0.15;

// Cap on how many of each bucket the headline/body text names explicitly — same "name the
// top few, not the whole list" discipline moversStrip (at-a-glance.js) already uses for its own
// up/down slices (`.slice(0,3)`). The FULL counts still appear in the summary line; this only
// bounds how many get spelled out by metric name.
export const SCANNER_PULSE_MAX_NAMED = 3;

function _pairKey(row) { return row.xKey + '|' + row.yKey; }

/**
 * Reduce one scanAllPairs() result's `.results` array into the small, persistable baseline this
 * device compares its NEXT run against. Only FDR-significant pairs are kept — the baseline is
 * "what the Scanner currently confirms," not every pair that merely cleared the effect-size floor
 * (scanAllPairs already returns only `|r| >= minAbsR` rows, but not all of those survive FDR).
 * Bounded by construction: FDR-confirmed pairs are a small fraction of everything tested (the
 * Scanner tab's own summary line — "`${fdrCount}` unlikely to be a fluke" — is routinely a double-
 * digit count against hundreds of pairs tested), so this blob stays small enough for
 * user_settings' plain jsonb column with no separate size budgeting.
 */
export function buildScannerPulseSnapshot(results, asOf) {
  const pairs = {};
  for (const row of results || []) {
    if (!row?.fdrSig) continue;
    pairs[_pairKey(row)] = { r: row.r, n: row.n };
  }
  return { asOf: asOf || new Date().toISOString().slice(0, 10), pairs };
}

/**
 * Compare a fresh scanAllPairs() `.results` array against this device's last persisted
 * buildScannerPulseSnapshot() output. Returns:
 *   { hasBaseline, confirmedCount, newly: [row...], shifted: [{...row, prevR}...] }
 * `newly`/`shifted` are sorted strongest-first (by |r|, by |Δr| respectively) — the same
 * "surface by effect size" ordering scanAllPairs itself already uses for its own results.
 * `hasBaseline:false` (no prior snapshot on this device) always returns empty newly/shifted —
 * see this file's header for why a cold start is never itself an alert.
 */
export function diffScannerPulse(results, prevSnapshot) {
  const confirmed = (results || []).filter(r => r?.fdrSig);
  if (!prevSnapshot?.pairs) {
    return { hasBaseline: false, confirmedCount: confirmed.length, newly: [], shifted: [] };
  }
  const prevPairs = prevSnapshot.pairs;
  const newly = [];
  const shifted = [];
  for (const row of confirmed) {
    const prev = prevPairs[_pairKey(row)];
    if (!prev) { newly.push(row); continue; }
    // -1e-9 absorbs float round-off right at the boundary (0.3 + 0.15 !== 0.45 in IEEE 754) —
    // a caller passing exactly-threshold deltas should see them count, not silently miss by a
    // float ULP.
    if (Math.abs(row.r - prev.r) >= SCANNER_PULSE_SHIFT_THRESHOLD - 1e-9) shifted.push({ ...row, prevR: prev.r });
  }
  newly.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  shifted.sort((a, b) => Math.abs(b.r - b.prevR) - Math.abs(a.r - a.prevR));
  return { hasBaseline: true, confirmedCount: confirmed.length, newly, shifted };
}

function _fmtR(r) { return (r >= 0 ? '+' : '') + r.toFixed(2); }

/** Pure — one line per surfaced pair, naming what moved, by how much, and the decision ("go look
 *  at it in Scanner"), per the standing "say the number and the decision" UI rule. Never claims
 *  causation — same "move together" framing the Scanner tab's own intro copy uses verbatim. */
export function describeScannerPulseRow(row, { isShift = false } = {}) {
  const rel = row.r >= 0 ? 'move together' : 'move opposite each other';
  if (isShift) {
    return `${row.xLabel} ↔ ${row.yLabel}: now ${_fmtR(row.r)} (was ${_fmtR(row.prevR)}) — ${rel}.`;
  }
  return `${row.xLabel} ↔ ${row.yLabel}: newly confirmed at ${_fmtR(row.r)} (n=${row.n}) — ${rel}.`;
}

/**
 * Pure — {title, lines, total} for the diff, or null when there's nothing worth surfacing
 * (no baseline yet, or baseline exists but nothing new/shifted — the "render nothing when
 * healthy" contract stream-freshness.js's worstStream() already established for this app).
 * `lines` is capped at SCANNER_PULSE_MAX_NAMED per bucket; `total` is the real, uncapped count
 * so the caller can say "+N more" rather than silently truncating.
 */
export function scannerPulseContent(diff) {
  if (!diff?.hasBaseline) return null;
  const total = diff.newly.length + diff.shifted.length;
  if (!total) return null;
  const namedNew = diff.newly.slice(0, SCANNER_PULSE_MAX_NAMED).map(r => describeScannerPulseRow(r, { isShift: false }));
  const remainingNamed = Math.max(0, SCANNER_PULSE_MAX_NAMED - namedNew.length);
  const namedShift = diff.shifted.slice(0, remainingNamed).map(r => describeScannerPulseRow(r, { isShift: true }));
  const title = total === 1
    ? '1 unusual correlation detected'
    : `${total} unusual correlations detected`;
  return { title, lines: [...namedNew, ...namedShift], total };
}
