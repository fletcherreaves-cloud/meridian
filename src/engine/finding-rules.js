// @ts-nocheck
import { resolveLaborTarget } from './labor-basis.js';
// ── Structured metadata for buildBrief's findings ────────────────────────────
// buildBrief emits findings as `{t, m}` — a severity tag plus one long prose sentence.
// That shape carries no rule id, no category, no dollar amount and no store, so every
// consumer that needed those had to recover them by reading the prose:
//
//   · analytics.js  string-sniffed `f.m` for 'CASH' / 'T-Red' / 'OVERTIME' / 'OEPE' …
//                   to bucket district issue counts
//   · store-analytics.js  matched `f.m.startsWith('TREND ALERT')` to find the two
//                   predictive alerts
//   · analytics.js  split `f.m` on an en-dash to separate title from detail — while
//                   buildBrief emits an em-dash, so the split never actually fired
//
// This attaches the real fields instead. It is deliberately ADDITIVE: `t` and `m` are
// left exactly as they were, so all ~25 existing consumers keep working untouched.
// New consumers read the structured fields.
//
// Field names mirror src/engine/attention-feed.js's item shape (`severity`, `category`,
// `dollars`, `loc`, `icon`) so both systems can share one ranker.
//
// `dollars` is DOLLARS AT STAKE PER DAY, the same basis attention-feed uses — not a
// total, not a projection. Rules with no honest dollar figure return 0 rather than a
// guess, because this value orders what the owner sees first.

// t (buildBrief's vocabulary) → severity (attention-feed's vocabulary)
export const T_TO_SEVERITY = { crit: 'crit', watch: 'warn', ok: 'info', fc: 'info' };

// Daily sales base. p.weeklySales/7 is the honest one: pSales/28 under-counts because
// it only sums matched days.
const daily = (p) => (p.weeklySales || 0) / 7;
const pos = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

// Sanity cap (item 1, UI/UX review 2026-12-15): a cash_sheet_daily parser bug (Briggs's
// parallel fix — not this file's job to correct the source data) can hand cashOSPct an
// implausible magnitude, and that multiplies straight through `dollars()` into a number that
// then reads as plain fact on a "Needs You Today" card — one live case showed $160,224
// "CRITICAL — CASH INTEGRITY" for a single store with no sanity check anywhere in the chain.
// 50% of a store's own daily sales as cash over/short is already far past anything real (the
// finding fires at all starting at 0.5% — three orders of magnitude below this cap), so
// anything past it gets clamped for the dollar figure AND flagged via `suspect` so the UI can
// say so rather than silently showing a smaller-but-still-fabricated number. This does not
// touch `p.cashOSPct` itself (still reported/graded as-is elsewhere) — only this derived
// dollars-at-stake figure and the flag are capped/computed here.
const CASH_OS_SANITY_CAP_PCT = 0.5;
// The cash finding is raised from p._cashIntegrity (30-day, dollar-weighted — cash-integrity.js), so
// its dollars-at-stake must come from that SAME rate, not from p.cashOSPct (a 42-day mean of daily
// %s). A hand-built `p` with no evaluator result keeps the old field.
const _cashPct = (p) => (p && p._cashIntegrity && p._cashIntegrity.pct != null) ? p._cashIntegrity.pct : (p.cashOSPct || 0);

export const FINDING_RULES = {
  // ── Controls / integrity ──
  cashOS:      { category: 'Controls',   icon: '💵',
                 dollars: (p) => Math.min(Math.abs(_cashPct(p)), CASH_OS_SANITY_CAP_PCT) * daily(p),
                 suspect: (p) => Math.abs(_cashPct(p)) > CASH_OS_SANITY_CAP_PCT,
                 dollarBasis: 'day' },
  // 2026-12-15 (cash_os_pct backfill + verification gate, memory/finding-cash-os-pct-backfill-
  // and-verification-gate-2026-12-15.md) — buildBrief demotes the CRITICAL cashOS rule above to
  // this WATCH-level sibling when p._cashOSMaskedZero is true (a day in the window still shows
  // the exact pre-backfill masking signature). Same category/icon/dollars shape as cashOS so any
  // consumer reading FINDING_RULES[f.rule] for a watch-tier finding renders this one no
  // differently from an ordinary Controls finding — it is a confidence/verification distinction
  // in the alert text, not a new kind of thing.
  cashOSUnverified: { category: 'Controls', icon: '💵',
                 dollars: (p) => Math.min(Math.abs(_cashPct(p)), CASH_OS_SANITY_CAP_PCT) * daily(p),
                 dollarBasis: 'day' },
  tRedAfter:   { category: 'Controls',   icon: '🧾', dollars: (p, t) => pos((p.tRedAPct || 0) - (t.tRedAPct || 0)) * daily(p), dollarBasis: 'day' },
  pettyCash:   { category: 'Controls',   icon: '💵', dollars: () => 0 },   // amount isn't averaged onto p — see notes
  deposit:     { category: 'Controls',   icon: '🏦', dollarBasis: 'day', dollars: (p) => {
                   // p.depositBaseline is a preformatted string like '20.00%'.
                   const base = parseFloat(String(p.depositBaseline || '')) / 100;
                   return base > 0 ? pos(base - (p.depositVsSalesRatio || 0)) * daily(p) : 0;
                 } },
  compound:    { category: 'Integrity',  icon: '🔍', dollars: (p, t) => pos((p.tRedAPct || 0) - (t.tRedAPct || 0.003)) * daily(p), dollarBasis: 'day' },
  r2p:         { category: 'Integrity',  icon: '🔍', dollars: () => 0 },   // no dollar basis tied to R2P
  posOver:     { category: 'Controls',   icon: '🧾', dollars: () => 0 },   // count only, no per-overring amount
  discounts:   { category: 'Controls',   icon: '🏷', dollars: (p) => pos((p.discPct || 0) - 0.065) * daily(p), dollarBasis: 'day' },

  // ── Labor ── (all day-basis: an hours/rate figure for the single graded day, not a period total)
  overtime:    { category: 'Labor',      icon: '⏱',  dollars: (p) => (p.otHrs || 0) * 1.5 * (p.avgRate || 12), dollarBasis: 'day' },
  // #164: the dollar figure on the labor finding now cites the same target that graded it
  // (resolveLaborTarget), not t.tLabor directly — previously the money attached to a labor
  // finding could be computed off a different number than the score/message that raised it.
  labor:       { category: 'Labor',      icon: '👥', dollars: (p, t) => pos((p.laborPct || 0) - (resolveLaborTarget(t) || 0)) * daily(p), dollarBasis: 'day' },
  tpph:        { category: 'Labor',      icon: '👥', dollarBasis: 'day', dollars: (p, t) =>
                   (t.tTpph > 0 && p.tpph > 0) ? pos((p.actHrs || 0) * (1 - p.tpph / t.tTpph)) * (p.avgRate || 12) : 0 },
  laborTrend:  { category: 'Labor',      icon: '📈', dollars: () => 0 },   // projection, not a current loss

  // ── Speed ──
  oepe:        { category: 'Speed',      icon: '🚗', dollarBasis: 'day', dollars: (p, t) =>
                   // same abandoned-cars proxy the message quotes, priced at avg check
                   (t.tOepe > 0 && p.oepe > t.tOepe) ? ((p.oepe - t.tOepe) / 30 * 4) * (p.avgCheck || 0) : 0 },
  oepeOk:      { category: 'Speed',      icon: '🚗', dollars: () => 0 },
  r2pDineIn:   { category: 'Speed',      icon: '🍽', dollars: () => 0 },
  parking:     { category: 'Speed',      icon: '🅿️', dollars: () => 0 },   // no guest count on p to price it
  oepeRecord:  { category: 'Speed',      icon: '🏆', dollars: () => 0 },   // an opportunity, not a loss
  oepeTrend:   { category: 'Speed',      icon: '📈', dollars: () => 0 },   // projection, not a current loss

  // ── Scheduling ──
  floorCrit:   { category: 'Scheduling', icon: '🗓', dollars: (p) => pos((p.floorMgmtNeeded || 0) - (p.floorHrsSched || 0)) * (p.avgRate || 12), dollarBasis: 'day' },
  floorWatch:  { category: 'Scheduling', icon: '🗓', dollars: (p) => pos((p.floorMgmtNeeded || 0) - (p.floorHrsSched || 0)) * (p.avgRate || 12), dollarBasis: 'day' },
  floorOk:     { category: 'Scheduling', icon: '🗓', dollars: () => 0 },

  // ── Positive / informational ──
  ctrlElite:   { category: 'Strength',   icon: '✅', dollars: () => 0 },
  ctrlStrong:  { category: 'Strength',   icon: '✅', dollars: () => 0 },
  opsElite:    { category: 'Strength',   icon: '✅', dollars: () => 0 },
  opsStrong:   { category: 'Strength',   icon: '✅', dollars: () => 0 },
  allClear:    { category: 'Strength',   icon: '✅', dollars: () => 0 },
  salesRecord: { category: 'Sales',      icon: '🏆', dollars: () => 0 },
  forecast:    { category: 'Forecast',   icon: '🔮', dollars: () => 0 },

  // ── Dispatch #94 Phase 3 — tol-based findings (engine/pipeline.js's TOL_FINDING_ACTION) ──
  // dollars:()=>0 throughout: these are graded against tolStatusesForStore's own {cur,off}
  // pair (engine/tolerance-status.js), which is NOT on the p/t objects this fn receives — the
  // same "no dollar basis available from p/t" situation r2p/posOver/parking already document
  // above. Wiring a real dollar figure through would mean threading tolStatusesForStore's
  // result into attachFindingMeta's call site, which is real follow-on work, not a guess to
  // paper over here.
  tolKvst:    { category: 'Speed',     icon: '🚗', dollars: () => 0 },
  tolCrewlbr: { category: 'Labor',     icon: '👥', dollars: () => 0 },
  tolBaseFd:  { category: 'Food Cost', icon: '🍟', dollars: () => 0 },
  tolFob:     { category: 'Food Cost', icon: '🍟', dollars: () => 0 },
  tolFobTot:  { category: 'Food Cost', icon: '🍟', dollars: () => 0 },
  tolCompW:   { category: 'Food Cost', icon: '🍟', dollars: () => 0 },
  tolRawW:    { category: 'Food Cost', icon: '🍟', dollars: () => 0 },
  tolCond:    { category: 'Food Cost', icon: '🍟', dollars: () => 0 },
  tolEmpMl:   { category: 'Food Cost', icon: '🍟', dollars: () => 0 },
  tolStatV:   { category: 'Food Cost', icon: '🍟', dollars: () => 0 },

  // ── Sales decline (Needs Attention fix) ──
  // dollars() takes only (p,t), and the trailing-28-day gap buildBrief computes for these two
  // is local to its own closure (via matchedVsLY, not derivable from p/t alone) — so it can't
  // be priced here the way cashOS/labor/etc. are. The real $ figure IS in the finding's own
  // prose (f.m). AttentionPanel (this fix's target) never reads f.dollars at all, only f.t/f.m,
  // so 0 has no visible effect there — same precedent as r2p/posOver/parking above.
  salesCrit:   { category: 'Sales',      icon: '📉', dollars: () => 0 },
  salesWatch:  { category: 'Sales',      icon: '📉', dollars: () => 0 },
};

// buildBrief writes the prose as "PREFIX — body". Splitting there gives a usable title
// and detail. (analytics.js:5114 tries this already but splits on an EN-dash while
// buildBrief emits an EM-dash, so it has always been a no-op.)
const EM_DASH = '—';
export function splitFindingText(m) {
  const s = String(m || '');
  const i = s.indexOf(EM_DASH);
  if (i < 0) {
    // No prefix — use the first sentence as the title.
    const dot = s.indexOf('. ');
    return dot > 0 ? { title: s.slice(0, dot + 1).trim(), detail: s.slice(dot + 1).trim() } : { title: s, detail: '' };
  }
  const head = s.slice(0, i).trim();                 // 'CRITICAL', 'WATCH', 'TREND ALERT'…
  const rest = s.slice(i + 1).trim();                // 'CASH INTEGRITY: Cash Over/Short…'
  const colon = rest.indexOf(':');
  return colon > 0
    ? { title: `${head} — ${rest.slice(0, colon).trim()}`, detail: rest.slice(colon + 1).trim() }
    : { title: head, detail: rest };
}

// Card req-1797365100007 (e): which coverage counter (p._cov, forecast.js compute6wk -- how many real
// days resolved for that metric inside the window) backs each rule's number. A finding raised off fewer
// than MIN_BASIS_DAYS real days, or off a stored value that fails its own verification, is a fallback
// number, and alert-quality.js's isUsableAlert() refuses to put it on a card. cashOS/cashOSUnverified are
// judged by cash-integrity.js itself (its own >=5 days + masked-zero gates), so only the masked-zero
// 'unverified' tier is marked here.
export const RULE_COVERAGE_KEY = {
  oepe: 'oepe', oepeRecord: 'oepe', r2p: 'r2p', r2pDineIn: 'r2p', parking: 'park', tpph: 'tpph',
  labor: 'laborPct', overtime: 'otHrs', tolCrewlbr: 'laborPct', tolKvst: 'kvst',
  tRedAfter: 'tRedAPct', compound: 'tRedAPct', discounts: 'discPct', posOver: 'posOverCnt',
};
export const MIN_BASIS_DAYS = 5;

/**
 * Attach structured fields to findings in place. `t` and `m` are never modified.
 * Findings without a known `rule` (e.g. the synthetic forecast-accuracy watch that
 * analytics.js injects) still get severity/title/detail, just no category or dollars.
 */
export function attachFindingMeta(findings, p = {}, t = {}, loc = null) {
  for (const f of (findings || [])) {
    if (!f || f.severity) continue;                  // already attached — don't double-apply
    const meta = FINDING_RULES[f.rule];
    const { title, detail } = splitFindingText(f.m);
    f.severity = T_TO_SEVERITY[f.t] || 'info';
    f.title = title;
    f.detail = f.detail || detail;                   // never clobber an explicit detail
    if (loc != null) f.loc = f.loc != null ? f.loc : loc;
    f.category = meta ? meta.category : (f.category || 'Other');
    f.icon = meta ? meta.icon : (f.icon || '•');
    let d = 0;
    if (meta) { try { d = meta.dollars(p, t) || 0; } catch { d = 0; } }
    f.dollars = Number.isFinite(d) ? d : 0;
    // Item 1, UI/UX review 2026-12-15: carry through what the dollar figure covers (a single
    // graded day's $ at stake, for every rule above that sets it — never a period total) and
    // whether its INPUT looked implausible before any cap was applied, so a presentation layer
    // (NeedsYouTodayTile) can say so instead of repeating a possibly-fabricated number as fact.
    f.dollarBasis = meta ? (meta.dollarBasis || null) : null;
    let suspect = false;
    if (meta && meta.suspect) { try { suspect = !!meta.suspect(p, t); } catch { suspect = false; } }
    f.suspect = suspect;
    // (e) the evidence behind the number. Only set when it can be known: a hand-built `p` with no
    // coverage map says nothing either way and stays trusted.
    const covKey = RULE_COVERAGE_KEY[f.rule];
    const cov = p && p._cov;
    if (covKey && cov && cov[covKey] != null) {
      f.basis = { metric: covKey, days: cov[covKey], thin: cov[covKey] < MIN_BASIS_DAYS };
    } else if (f.rule === 'cashOSUnverified' && p && p._cashIntegrity && p._cashIntegrity.level === 'unverified') {
      f.basis = { metric: 'cashOSPct', days: p._cashIntegrity.days, unverified: true };
    }
  }
  return findings;
}
