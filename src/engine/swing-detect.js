// @ts-nocheck
// ── Sustained one-directional swing detection ────────────────────────────────
// Notes 58 #4 (owner, "an absolute must"): when any metric — sales and guest counts
// first — takes a large one-directional swing, it has to light up the app. There must
// be no way for it to go unnoticed.
//
// The live case that motivated it: store 10422 lost a quarter of its business over
// five weeks and nothing in Meridian said so.
//
// ── HOW THE THRESHOLD WAS CHOSEN ────────────────────────────────────────────
// Not picked by feel. Measured against 676 store-weeks of real vs-LY data across all
// 27 stores (2026-02-01 → 2026-08-07, qsr_daily_activity_rollup):
//
//     median  +0.8%      p10  -6.3%
//     stdev   10.7pp     p5   -8.7%      p1  -12.9%
//
// Weekly vs-LY is NOISY — a 10pp standard deviation means a single bad week is
// unremarkable. So a single week can't be the trigger; what separates a real problem
// from noise is a SUSTAINED run in one direction. Requiring two consecutive weeks
// below a threshold, measured on that same real data:
//
//     both weeks < -8%   →  2 of 27 stores   (10422, 35242)
//     both weeks < -10%  →  1 of 27 stores   (10422)
//     both weeks < -12%  →  1 of 27 stores   (10422)
//     both weeks < -20%  →  0 of 27 stores
//
// So CRIT at two consecutive weeks ≤ -10% isolates exactly the store the owner
// flagged, and WARN at ≤ -8% adds the one genuine near-miss (35242, -10.6% sales /
// -16.5% guests, $14.9k behind LY). A single week ≤ -13% is a p1 event and worth
// flagging on its own without waiting for a second week to confirm.
//
// Recalibrate with scripts/ against fresh data if the business changes shape — the
// numbers above are an empirical snapshot, not a law.
//
// ── WHY GUESTS MATTER SEPARATELY ────────────────────────────────────────────
// Comparing the sales swing to the guest swing says WHAT KIND of problem it is, which
// is the first thing the owner asked the alarm to establish:
//   guests down ≈ sales down   → traffic loss (operational, competitive, external)
//   sales down, guests flat    → check mix / pricing / promo
//   guests down MORE than sales→ traffic loss with average check holding or rising
// 10422 is the third case: sales -20.8%, guests -22.4%.

export const SWING_DEFAULTS = {
  critPct: -10,      // two+ consecutive periods at or below this → critical
  warnPct: -8,       // two+ consecutive periods at or below this → watch
  spikePct: -13,     // a SINGLE period this bad (≈p1) fires on its own
  minRun: 2,         // consecutive periods required for the sustained rule
  upCritPct: 15,     // large positive swings are surfaced too — the owner asked for
  upWarnPct: 12,     // "one-directional", not "negative". An unexplained +20% is a
                     // data problem or an opportunity, and both deserve a look.
};

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/**
 * Build a vs-baseline percentage series from period buckets.
 * `periods`: [{ label, cur, base, curGuests?, baseGuests? }] ordered OLDEST → NEWEST.
 */
export function pctSeries(periods = []) {
  return (periods || []).filter(p => p && p.base > 0).map(p => ({
    label: p.label,
    pct: ((p.cur - p.base) / p.base) * 100,
    dollars: p.cur - p.base,
    guestPct: (p.baseGuests > 0 && p.curGuests != null)
      ? ((p.curGuests - p.baseGuests) / p.baseGuests) * 100 : null,
  }));
}

/**
 * Detect a sustained one-directional swing at the END of the series (the current
 * situation — not a historical excursion that has already recovered).
 * Returns null when nothing fires.
 */
export function detectSwing(periods = [], opts = {}) {
  const o = { ...SWING_DEFAULTS, ...opts };
  const s = pctSeries(periods);
  if (!s.length) return null;

  const last = s[s.length - 1];

  // Length of the run ending at the most recent period, in each direction.
  const runBelow = (thr) => {
    let n = 0;
    for (let i = s.length - 1; i >= 0 && s[i].pct <= thr; i--) n++;
    return n;
  };
  const runAbove = (thr) => {
    let n = 0;
    for (let i = s.length - 1; i >= 0 && s[i].pct >= thr; i--) n++;
    return n;
  };

  let severity = null, rule = null, run = 0;

  if (runBelow(o.critPct) >= o.minRun)      { severity = 'crit'; rule = 'sustained-down'; run = runBelow(o.critPct); }
  else if (last.pct <= o.spikePct)          { severity = 'crit'; rule = 'spike-down';     run = 1; }
  else if (runBelow(o.warnPct) >= o.minRun) { severity = 'warn'; rule = 'sustained-down'; run = runBelow(o.warnPct); }
  else if (runAbove(o.upCritPct) >= o.minRun) { severity = 'warn'; rule = 'sustained-up'; run = runAbove(o.upCritPct); }
  else if (runAbove(o.upWarnPct) >= o.minRun) { severity = 'info'; rule = 'sustained-up'; run = runAbove(o.upWarnPct); }

  if (!severity) return null;

  const window = s.slice(-Math.max(run, 1));
  const avgPct = mean(window.map(w => w.pct));
  const guestVals = window.map(w => w.guestPct).filter(v => v != null);
  const avgGuestPct = guestVals.length ? mean(guestVals) : null;

  return {
    rule,
    severity,
    direction: avgPct < 0 ? 'down' : 'up',
    run,                                   // consecutive periods in this state
    pct: avgPct,                           // avg vs-baseline % across the run
    latestPct: last.pct,
    dollars: window.reduce((a, w) => a + w.dollars, 0),
    guestPct: avgGuestPct,
    from: window[0].label,
    to: last.label,
    kind: classify(avgPct, avgGuestPct),
  };
}

/**
 * What kind of problem the sales-vs-guest relationship implies. This is the
 * "operational or otherwise" first cut the owner asked the alarm to make.
 */
export function classify(pct, guestPct) {
  if (guestPct == null) return 'unknown';
  const gap = pct - guestPct;                       // + means sales held up better
  if (Math.abs(guestPct) < 2 && Math.abs(pct) >= 5) return 'check-mix';
  if (gap > 4) return 'traffic-loss-check-holding';  // guests fell much harder
  if (gap < -4) return 'check-erosion';              // sales fell harder than traffic
  return 'traffic';                                  // both moved together
}

// Down-direction framing — unchanged from before this fix, and still the right wording
// for a crit swing (CriticalSwing's modal only ever shows a 'down' swing: only `down` runs
// reach severity 'crit' in detectSwing above, so this export staying direction-agnostic
// never produced a wrong sentence there). It DID produce a wrong one for an `up` swing's
// attention-feed `detail` text (item 2, Momentum Watch review 2026-12-15) — "guest count
// fell faster than sales" read on top of a +22.1%/+16% gain. `kindLabel` below is the
// direction-aware version; this export is kept for the crit-only modal and for
// movers-alert.js, which is deliberately down-only (no up-swing rule there at all — see
// that file's own header) and so never needs the `up` framing.
export const KIND_LABEL = {
  traffic: 'Traffic moved with sales — points to volume, not pricing.',
  'traffic-loss-check-holding': 'Guest count fell faster than sales — losing visits while average check holds.',
  'check-erosion': 'Sales fell faster than guest count — average check is eroding.',
  'check-mix': 'Guest count is roughly flat — look at mix, pricing or promo, not traffic.',
  unknown: 'No guest-count data for this window.',
};

// Direction-aware version of the above. `kind` only names which leg (sales vs guests) moved
// more — it carries no sign — so reusing KIND_LABEL's down-framed sentence on an `up` swing
// produced the self-contradicting banner this was fixed for (direction 'up', text "fell
// faster"). Same classification, sign-correct wording either way.
export function kindLabel(kind, direction = 'down') {
  if (direction !== 'up') return KIND_LABEL[kind] || '';
  switch (kind) {
    case 'traffic-loss-check-holding':
      return 'Sales grew faster than guest count — average check is rising as volume grows.';
    case 'check-erosion':
      return 'Guest count grew faster than sales — average check is softening as volume grows.';
    case 'traffic':
    case 'check-mix':
    case 'unknown':
    default:
      return KIND_LABEL[kind] || '';
  }
}

/**
 * Turn a swing into an attention-feed item (same shape as src/engine/attention-feed.js
 * so it ranks alongside every other signal).
 */
// 2026-12-15 (dispatch, production data check, owner report: "the Momentum Watch banner
// still headlines a 4-week-old alert... with contradictory wording"). `runTxt` used to read
// unconditionally "this week" for a one-week swing (`swing.run<=1`) — a claim about RIGHT NOW
// that the banner has no way to back up once its underlying feed (qsrActSummaryRows, paused for
// QSRSoft compliance since 2026-11-17 — see swing-feed.js's swingFeedFreshness) has been frozen
// for weeks: the item's own `detail` field already shows the real week-ending date
// (`swing.to`), so "this week" directly contradicted the date sitting right next to it. Using
// the swing's own real date instead of a relative claim removes the contradiction regardless of
// whether the feed is live or frozen — it is equally accurate either way, just more honest when
// stale. `swing.to` is a 'YYYY-MM-DD' string (weeklyBuckets' own `label`).
const _shortDate = (ymd) => {
  const d = new Date(ymd + 'T12:00:00');
  return isNaN(d) ? ymd : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

export function swingItem(loc, swing, storeName = String, metricLabel = 'Sales') {
  if (!swing) return null;
  const dir = swing.direction === 'down' ? 'down' : 'up';
  const arrow = dir === 'down' ? '📉' : '📈';
  const pct = `${swing.pct >= 0 ? '+' : ''}${swing.pct.toFixed(1)}%`;
  const guests = swing.guestPct != null
    ? ` · guests ${swing.guestPct >= 0 ? '+' : ''}${swing.guestPct.toFixed(1)}%` : '';
  const runTxt = swing.run > 1 ? `${swing.run} weeks running` : `week of ${_shortDate(swing.to)}`;
  return {
    id: `swing-${loc}-${metricLabel.toLowerCase()}`,
    severity: swing.severity,
    category: 'Swing',
    icon: arrow,
    title: `${storeName(loc)} — ${metricLabel.toLowerCase()} ${dir} ${pct} vs LY (${runTxt})`,
    detail: `${swing.from} → ${swing.to} · ${Math.round(Math.abs(swing.dollars)).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })} vs LY${guests}. ${kindLabel(swing.kind, swing.direction)}`,
    dollars: swing.dollars,
    loc,
    nav: 'analytics',
    // Consumed by the acknowledgement layer: a crit swing must be clicked to clear,
    // so it cannot be scrolled past. Notes 58 #4.
    requiresAck: swing.severity === 'crit',
    swing,
  };
}
