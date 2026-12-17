// @ts-nocheck
// ── What Needs My Attention Now ───────────────────────────────────────────────
// Fuses cross-domain signals into ONE ranked feed so the owner can triage the day
// in a single glance instead of opening eight panels. Each detector is a small pure
// function returning attention items; rankAttention orders them (severity, then $).
//
// Item shape: { id, severity:'crit'|'warn'|'info', category, icon, title, detail,
//               dollars, loc?, nav }  — `nav` is the panel/modal id to open on click.
//
// Design: detectors take already-computed inputs (dollar-weighted district rates,
// matched vs-LY, freshness) so the engine stays pure and testable; the panel does
// the data-gathering. District comparisons are dollar-weighted (never average
// averages), matching the app-wide standing rule.

import { prepareAlerts, rankByDollars } from './alert-quality.js';

export const SEV = { crit: 3, warn: 2, info: 1 };
export const SEV_META = {
  crit: { word: 'Critical', color: 'var(--crit)' },
  warn: { word: 'Watch', color: '#f5bc00' },
  info: { word: 'FYI', color: '#38bdf8' },
};

const money = (n) => `$${Math.round(Math.abs(n || 0)).toLocaleString()}`;

// FOB outliers — stores whose controllable FOB% runs well above the district
// (dollar-weighted) rate. `dollars` = excess FOB $ vs the district rate (what's at
// stake). Our FOB% is the 6 controllables ÷ sales, so the comparison is relative to
// the district, not an absolute band.
export function fobOutliers(fobByStore = {}, storeName = String, { mult = 1.3, minExcess = 500 } = {}) {
  const entries = Object.entries(fobByStore).filter(([, v]) => v && v.sales > 0 && v.fobPct != null);
  if (entries.length < 3) return [];
  const totFob = entries.reduce((a, [, v]) => a + (v.fob$ || 0), 0);
  const totSales = entries.reduce((a, [, v]) => a + v.sales, 0);
  const distRate = totSales ? totFob / totSales : 0;
  if (distRate <= 0) return [];
  const out = [];
  for (const [loc, v] of entries) {
    if (v.fobPct > distRate * mult) {
      const excess = (v.fobPct - distRate) * v.sales;
      if (excess >= minExcess) out.push({
        id: 'fob-' + loc, severity: v.fobPct > distRate * 1.6 ? 'crit' : 'warn',
        category: 'Food Cost', icon: '🍟',
        title: `${storeName(loc)} — FOB running hot`,
        detail: `${(v.fobPct * 100).toFixed(2)}% vs district ${(distRate * 100).toFixed(2)}% · ~${money(excess)} excess`,
        dollars: excess, loc, nav: 'fob',
      });
    }
  }
  return out;
}

// Merge two loc-keyed sales-vs-LY row sets, keeping whichever shows the WORSE (more
// negative) relative gap per loc. Lets a caller feed salesBehindLY both a single-period
// view and a rolling multi-week window, so a real decline surfaces whichever window
// catches it — a trend that never clears the threshold in one specific week (the panel's
// currently-selected dateRange) still surfaces via the rolling window, and a genuine
// single-week collapse still surfaces even if the rolling window hasn't caught up yet
// (Notes 63 part 2 — attention-now.js previously only evaluated the current dateRange).
export function mergeWorstSalesLY(a = [], b = []) {
  const byLoc = new Map();
  for (const r of (a || [])) if (r && r.ly > 0) byLoc.set(r.loc, r);
  for (const r of (b || [])) {
    if (!r || !(r.ly > 0)) continue;
    const existing = byLoc.get(r.loc);
    if (!existing || (r.cur - r.ly) / r.ly < (existing.cur - existing.ly) / existing.ly) byLoc.set(r.loc, r);
  }
  return [...byLoc.values()];
}

// Stores behind last year on sales (matched period). `rows` = [{loc, cur, ly}].
export function salesBehindLY(rows = [], storeName = String, { minGap = 1000 } = {}) {
  const out = [];
  for (const r of (rows || [])) {
    if (r && r.ly > 0 && r.cur != null) {
      const gap = r.cur - r.ly;
      if (gap < -minGap) out.push({
        id: 'ly-' + r.loc, severity: gap < -r.ly * 0.05 ? 'warn' : 'info',
        category: 'Sales', icon: '📉',
        title: `${storeName(r.loc)} — behind last year`,
        detail: `${money(gap)} vs LY (${((gap / r.ly) * 100).toFixed(2)}%)`,
        dollars: gap, loc: r.loc, nav: 'analytics',
      });
    }
  }
  return out;
}

// Data staleness — auto-sync health.
export function staleData(ageDays) {
  if (ageDays == null) return [];
  if (ageDays > 14) return [{ id: 'stale', severity: 'crit', category: 'Data', icon: '🛰',
    title: `Sales data is ${ageDays} days old`, detail: 'QSRSoft auto-sync may be down — check Signals → Sync.', dollars: 0, nav: 'signals' }];
  if (ageDays > 7) return [{ id: 'stale', severity: 'warn', category: 'Data', icon: '🛰',
    title: `Sales data is ${ageDays} days old`, detail: 'Verify the auto-sync is running.', dollars: 0, nav: 'signals' }];
  return [];
}

// Slow drive-thru — stores over their DT serve-time target. `rows` = [{loc, dt, target,
// dollars?}]. `dollars` (Decisions Panel Inventory salvage #4) is optional and defaults to 0 —
// engine/revenue-opportunity.js's computeOepeDollarGap() is the real per-store $ value when a
// caller has it (see attention-now.js's useAttentionFeed); this fills the gap that detector's
// own header comment used to name ("slowDT currently reports dollars: 0, so slow drive-thrus
// cannot rank against FOB or sales items") without forcing every caller to supply it.
export function slowDT(rows = [], storeName = String, { minOver = 15 } = {}) {
  const out = [];
  for (const r of (rows || [])) {
    if (r && r.dt != null && r.target != null && r.dt > r.target + minOver) {
      out.push({
        id: 'dt-' + r.loc, severity: r.dt > r.target + 45 ? 'warn' : 'info',
        category: 'Speed', icon: '🚗',
        title: `${storeName(r.loc)} — drive-thru slow`,
        detail: `${Math.round(r.dt)}s OEPE vs ${Math.round(r.target)}s target (+${Math.round(r.dt - r.target)}s)`,
        dollars: r.dollars || 0, loc: r.loc, nav: 'signals',
      });
    }
  }
  return out;
}

// Visit-readiness risk — stores at risk of failing a graded visit, or carrying an
// elevated food-safety flag. `stores` = computeVisitReadiness() output rows.
export function visitRisk(stores = [], storeName = String) {
  const out = [];
  // Accept either the array of store rows or computeVisitReadiness()'s full result object.
  // Passing the object crashed the Attention Now panel with "(e||[]) is not iterable";
  // a detector should degrade, never take a panel down.
  const list = Array.isArray(stores) ? stores : (stores && Array.isArray(stores.stores) ? stores.stores : []);
  for (const s of list) {
    if (!s || !s.loc) continue;
    if (s.fsFlag === 'elevated') out.push({
      id: 'fs-' + s.loc, severity: 'crit', category: 'Food Safety', icon: '🧊',
      title: `${storeName(s.loc)} — food-safety risk elevated`,
      detail: `Waste / holding proxies elevated${s.fsScore != null ? ` (score ${Math.round(s.fsScore)})` : ''}`,
      dollars: 0, loc: s.loc, nav: 'analytics',
    });
    if (s.band === 'at-risk') out.push({
      id: 'visit-' + s.loc, severity: 'warn', category: 'Visit Readiness', icon: '🎓',
      title: `${storeName(s.loc)} — visit-readiness at risk`,
      // Dispatch28 -- was a generic "coach before the next CFV/RGR" regardless of store; now
      // the same per-store verdict the Visit Readiness panel itself shows (visit-readiness.js's
      // buildVerdict), so the two surfaces never disagree about what to coach (the "diff the
      // two computations" lesson -- this reads s.verdict rather than re-deriving its own text).
      detail: `Readiness ${Math.round(s.readiness)}/100 (at-risk) — ${s.verdict || 'coach before the next CFV/RGR'}`,
      dollars: 0, loc: s.loc, nav: 'analytics',
    });
  }
  return out;
}

// CSAT comment opportunities (GH #317) — rankCommentOpportunities() (engine/csat-opportunities.js)
// already ranks stores by real detractor volume with honesty guardrails baked in (absolute
// detractor count first so a 1-of-1 store can't outrank a 30-of-120 one, a Wilson-lower-bound
// confidence-adjusted rate, thin-sample flagging below MIN_N) — it was fully built and already
// feeds the SMG VOICE panel's own Opportunities tab, but nothing fed its output into this
// cross-domain feed, so a store's worst guest-comment trend never surfaced alongside FOB/sales/
// speed issues in one place. `csat` = rankCommentOpportunities()'s own return shape
// ({stores:[...], district:{...}}), not raw ds.smgRows — this stays a pure function over an
// already-computed result, matching every other detector in this file. Thresholds here are a
// judgment call, not a measured cut (unlike e.g. the swing alarm's -10%): minDetractors default
// chosen conservatively so a 1-2-comment blip doesn't page the owner; crit reserved for a
// non-thin sample with a genuinely high confidence-adjusted negative rate.
export function csatOpportunityAlerts(csat, storeName = String, { minDetractors = 3, critRate = 0.3 } = {}) {
  const stores = (csat && Array.isArray(csat.stores)) ? csat.stores : [];
  const out = [];
  for (const s of stores) {
    if (!s || !s.loc || !(s.opportunity >= minDetractors)) continue;
    const top = (s.topThemes || [])[0];
    const rateTxt = `${Math.round((s.negRateAdj || 0) * 100)}% negative${s.thin ? ' (thin sample)' : ''}`;
    out.push({
      id: 'csat-' + s.loc, severity: (!s.thin && s.negRateAdj >= critRate) ? 'crit' : 'warn',
      category: 'Guest Voice', icon: '💬',
      title: `${storeName(s.loc)} — ${s.opportunity} unhappy guest comment${s.opportunity === 1 ? '' : 's'}`,
      detail: top ? `Top issue: ${top.label} (${top.count}) · ${rateTxt}` : rateTxt,
      dollars: 0, loc: s.loc, nav: 'smg-voice',
    });
  }
  return out;
}

// Guest-count vs LY (GH #316) — sales is covered by salesBehindLY above; guest counts, the
// metric the whole McValue traffic story is about, had zero detector despite the inputs
// already being pulled (qsr_daily_activity's proj_total_transactions, reachable via vs-ly.js's
// matchedVsLY(ds, [loc], range, 'gc')). Mirrors salesBehindLY's shape exactly. `dollars` stays
// 0 — a guest-count gap alone has no honest $ value without an assumed average check, and
// finding-rules.js's convention is 0 over a guess; trafficDivergenceAlerts below is where a
// defensible $ figure exists (it has both legs, sales AND guests, to compute one).
// `rows` = [{loc, cur, ly}] in GUEST COUNTS, matched-day / auto-first — never raw ds rows.
export function gcBehindLY(rows = [], storeName = String, { minGap = 20 } = {}) {
  const out = [];
  for (const r of (rows || [])) {
    if (r && r.ly > 0 && r.cur != null) {
      const gap = r.cur - r.ly;
      if (gap < -minGap) out.push({
        id: 'gc-' + r.loc, severity: gap < -r.ly * 0.05 ? 'warn' : 'info',
        category: 'Traffic', icon: '🚶',
        title: `${storeName(r.loc)} — guest counts down`,
        detail: `${Math.round(Math.abs(gap)).toLocaleString()} fewer guests vs LY (${((gap / r.ly) * 100).toFixed(2)}%)`,
        dollars: 0, loc: r.loc, nav: 'analytics',
      });
    }
  }
  return out;
}

// Traffic/sales divergence — the McValue 2.0 signature (GH #316): sales holding or rising
// while guest counts fall (fewer, bigger transactions masking a real traffic problem a
// sales-only detector cannot see — issue #316's own point: "a store holding sales on fewer,
// larger transactions looks fine on a sales detector and is not fine"), or the reverse (more
// guests, falling sales — an average-check/mix problem). `rows` = [{loc, curSales, lySales,
// curGc, lyGc}], both legs matched-day sums over the SAME window (attention-now.js builds this
// from two matchedVsLY calls — 'sales' then 'gc' — against one shared rolling range, so the two
// percentages are directly comparable; mergeWorstSalesLY's per-metric worst-of-two-windows
// picks could otherwise land each side on a different window). Only the sales-holds/GC-falls
// direction gets an honest $ figure: lost guests x the store's OWN current average check
// (curSales/curGc — both already matched-day quantities in `rows`, no external assumption).
// The reverse direction is flagged for visibility with dollars:0, since dollarizing an
// average-check/mix shift is a real guess — finding-rules.js's convention is 0 over a guess.
export function trafficDivergenceAlerts(rows = [], storeName = String, { gcDropPct = 0.03, salesHoldPct = 0.01, critGcDropPct = 0.06 } = {}) {
  const out = [];
  for (const r of (rows || [])) {
    if (!r || !(r.lySales > 0) || !(r.lyGc > 0) || r.curGc == null || r.curSales == null) continue;
    const salesPct = (r.curSales - r.lySales) / r.lySales;
    const gcPct = (r.curGc - r.lyGc) / r.lyGc;
    if (salesPct >= -salesHoldPct && gcPct <= -gcDropPct) {
      const lostGuests = r.lyGc - r.curGc;
      const avgCheck = r.curGc > 0 ? r.curSales / r.curGc : 0;
      const dollars = lostGuests * avgCheck;
      out.push({
        id: 'trafficdiv-' + r.loc, severity: gcPct <= -critGcDropPct ? 'crit' : 'warn',
        category: 'Traffic', icon: '🔀',
        title: `${storeName(r.loc)} — sales holding, traffic falling`,
        detail: `GC ${(gcPct * 100).toFixed(1)}% vs LY while sales ${salesPct >= 0 ? '+' : ''}${(salesPct * 100).toFixed(1)}% — ~${Math.round(lostGuests).toLocaleString()} fewer guests, ~${money(dollars)} at current avg check`,
        dollars, loc: r.loc, nav: 'analytics',
      });
    } else if (gcPct >= gcDropPct && salesPct <= -salesHoldPct) {
      out.push({
        id: 'trafficdiv-' + r.loc, severity: 'info',
        category: 'Traffic', icon: '🔀',
        title: `${storeName(r.loc)} — traffic up, sales down`,
        detail: `GC +${(gcPct * 100).toFixed(1)}% vs LY while sales ${(salesPct * 100).toFixed(1)}% — average-check / mix pressure`,
        dollars: 0, loc: r.loc, nav: 'analytics',
      });
    }
  }
  return out;
}

// Signal decay — saved correlations (watching/confirmed) whose stored history shows
// the relationship weakening: latest |within_r| well below its historical peak.
export function signalDecay(saved = [], { dropFrac = 0.35 } = {}) {
  const out = [];
  for (const c of (saved || [])) {
    if (!c || (c.status !== 'watching' && c.status !== 'confirmed')) continue;
    const hist = (c.history || []).filter(h => h && h.withinR != null);
    if (hist.length < 2) continue;
    const peak = Math.max(...hist.map(h => Math.abs(h.withinR)));
    const latest = Math.abs(hist[hist.length - 1].withinR);
    if (peak > 0 && latest < peak * (1 - dropFrac)) out.push({
      id: 'decay-' + (c.outcomeKey || '') + '-' + (c.driverKey || ''), severity: 'info',
      category: 'Signal Decay', icon: '🔗',
      title: `Fading link: ${c.driverLabel} → ${c.outcomeLabel}`,
      detail: `Strength ${latest.toFixed(2)} now vs ${peak.toFixed(2)} peak — re-check this saved signal`,
      dollars: 0, nav: 'signals',
    });
  }
  return out;
}

// FOB over the store's OWN target (distinct from fobOutliers, which compares to the district). `dollars`
// = FOB $ above target. `targetsByLoc` = DEFAULT_TARGETS keyed by loc (padded or unpadded).
export function fobOverTarget(fobByStore = {}, targetsByLoc = {}, storeName = String, { minExcess = 500 } = {}) {
  const out = [];
  for (const [loc, v] of Object.entries(fobByStore)) {
    if (!v || !(v.sales > 0) || v.fobPct == null) continue;
    const tg = targetsByLoc[loc] || targetsByLoc[String(loc).replace(/^0+/, '')] || {};
    const tgt = tg.tFOBTarget != null ? Number(tg.tFOBTarget) : null;
    if (tgt == null) continue;
    const overPp = (v.fobPct - tgt) * 100;
    const excess = (v.fobPct - tgt) * v.sales;
    if (overPp > 0.05 && excess >= minExcess) out.push({
      id: 'fobtgt-' + loc, severity: overPp > 0.5 ? 'warn' : 'info',
      category: 'Food Cost', icon: '🎯',
      title: `${storeName(loc)} — FOB over target`,
      detail: `${(v.fobPct * 100).toFixed(2)}% vs ${(tgt * 100).toFixed(2)}% target (+${overPp.toFixed(2)}pp) · ~${money(excess)} over`,
      dollars: excess, loc, nav: 'fob',
    });
  }
  return out;
}

// Opportunity $ (memory/design-opportunity-dollars.md) — one CROSS-DOMAIN item per store,
// combining the Labor + Food + GC pillars into a single "here's your biggest $ opportunity"
// signal. `perStore` is computeOpportunity()'s own per-store array (engine/opportunity.js via
// engine/opportunity-district.js), already floored at $0 and disjoint by construction.
// Deliberately separate from fobOutliers/fobOverTarget above (FOB-only, compared against a
// district multiple or a raw target) rather than a replacement for either -- this is the
// combined view the design doc calls "makes the $ real and cross-domain," not a re-derivation
// of the same FOB $ under a new name.
export function opportunityAlerts(perStore = [], storeName = String, { minTotal = 1500 } = {}) {
  const out = [];
  for (const p of (perStore || [])) {
    if (!p || !(p.total$ > 0) || p.total$ < minTotal) continue;
    const drivers = [['Labor', p.labor$ || 0], ['Food', p.food$ || 0], ['GC/Sales', p.gc$ || 0]]
      .sort((a, b) => b[1] - a[1]);
    const [topName, topAmt] = drivers[0];
    out.push({
      id: 'opp-' + p.loc, severity: p.total$ >= minTotal * 3 ? 'warn' : 'info',
      category: 'Opportunity', icon: '💰',
      title: `${storeName(p.loc)} — ${money(p.total$)} recoverable`,
      detail: `Biggest driver: ${topName} (~${money(topAmt)}) · MTD vs target`,
      dollars: p.total$, loc: p.loc, nav: 'opportunity-dollars',
    });
  }
  return out;
}

// Cross-store inventory transfer opportunities (Decisions Panel Inventory salvage #2,
// decisions-panel-inventory-2026-08-10.md) — computeTransfers() (engine/inventory-transfers.js)
// already does the real haversine-distance same-state overstock<->understock matching; this
// rolls its per-item rows up to ONE item per SENDING store (a store with a dozen transferable
// items doesn't need a dozen rows in a "what to look at today" feed) and gives it the natural
// `dollars` value computeTransfers already computes -- the exact gap slowDT's own comment
// names ("slowDT currently reports dollars: 0, so slow drive-thrus cannot rank against FOB or
// sales items"; this detector doesn't fix that one, but is the same class of gap, now closed
// for transfers). `transferRows` = computeTransfers()'s own output array.
export function transferOpportunities(transferRows = [], storeName = String, { minValue = 300 } = {}) {
  const byLoc = new Map();
  for (const t of (transferRows || [])) {
    if (!t || t.noRecipient || !(t.value > 0)) continue; // only real, receivable transfers
    const b = byLoc.get(t.sendLoc) || { total: 0, items: 0 };
    b.total += t.value; b.items += 1;
    byLoc.set(t.sendLoc, b);
  }
  const out = [];
  for (const [loc, b] of byLoc) {
    if (b.total < minValue) continue;
    out.push({
      id: 'xfer-' + loc, severity: b.total >= minValue * 3 ? 'warn' : 'info',
      category: 'Inventory', icon: '🚚',
      title: `${storeName(loc)} — ${money(b.total)} transferable to other stores`,
      detail: `${b.items} item${b.items === 1 ? '' : 's'} overstocked here with a same-state store that needs it`,
      dollars: b.total, loc, nav: 'inventory',
    });
  }
  return out;
}

// Duplicate-WRIN integrity flags (Decisions Panel Inventory salvage #3) — adapts
// rollupByWRIN()'s (engine/inventory-transfers.js) per-store rollup output into the shape
// integrityFlags() above already expects, rather than inventing a parallel detector: "usage
// split across N WRINs, verify manager is using the correct one" is exactly the kind of
// pass-through integrity finding that function exists for. Caller concats this into the same
// `integrityItems` array it already builds for buildAttentionFeed's `integrityItems` param --
// no new buildAttentionFeed parameter needed. `rollupRows` = rollupByWRIN()'s own output array
// (per store — call it once per store, or concat multiple stores' output before calling this).
export function duplicateWrinFlags(rollupRows = [], storeName = String) {
  return (rollupRows || [])
    .filter(r => r && r.rollupNote)
    .map(r => ({
      id: 'wrin-' + r.loc + '-' + r.wrin, loc: r.loc, severity: 'info',
      title: `${storeName(r.loc)} — duplicate WRIN usage (${r.description || r.wrin})`,
      detail: r.rollupNote, dollars: 0, nav: 'inventory',
    }));
}

// Daypart erosion — competitive pressure signal (Decisions Panel Inventory salvage #5,
// decisions-panel-inventory-2026-08-10.md). computeDaypartErosion() (engine/revenue-
// opportunity.js) already does the real asymmetric-decline detection; this only fires an
// attention item on the subset that's actionable ("check what opened near this store"), not
// every store with any erosion result (most resolve to "stable" or "declining together" — see
// that function's own explanation text, neither of which is a signal worth a feed row).
// `erosionRows` = [{loc, result}] where `result` is computeDaypartErosion()'s own output.
export function daypartErosionAlerts(erosionRows = [], storeName = String) {
  const out = [];
  for (const r of (erosionRows || [])) {
    if (!r || r.loc == null || !r.result || !r.result.competitiveSignal) continue;
    out.push({
      id: 'erosion-' + r.loc, severity: 'warn',
      category: 'Competitive', icon: '🔍',
      title: `${storeName(r.loc)} — possible competitive pressure`,
      detail: r.result.explanation,
      dollars: 0, loc: r.loc, nav: 'revintel',
    });
  }
  return out;
}

// Forecast-calibration gap (Decisions Panel Inventory salvage #6, decisions-panel-inventory-
// 2026-08-10.md) — a store with a genuinely inaccurate forecast (MAPE above threshold) but
// otherwise showing green: no crit or warn item from any OTHER detector this run. "Operationally
// green but the forecast is broken" is structurally invisible to buildBrief (operational metrics
// only) and to every other detector here (none of them look at MAPE) — the only way to see it is
// to check for a high MAPE AND the absence of anything else flagged for that store, which means
// this one necessarily runs after the rest of the feed is assembled, unlike every detector above.
// `mapeRows` = [{loc, mape}] (mape as already-percent, e.g. 14.2 for 14.2%). `priorItems` = the
// flat list of every other detector's output for this feed (already computed by the caller).
export function forecastCalibrationGap(mapeRows = [], priorItems = [], storeName = String, { minMape = 12 } = {}) {
  const flaggedLocs = new Set((priorItems || [])
    .filter(i => i && i.loc != null && (i.severity === 'crit' || i.severity === 'warn'))
    .map(i => String(i.loc)));
  const out = [];
  for (const r of (mapeRows || [])) {
    if (!r || r.loc == null || r.mape == null) continue;
    const loc = String(r.loc);
    if (r.mape > minMape && !flaggedLocs.has(loc)) {
      out.push({
        id: 'calgap-' + loc, severity: 'warn', category: 'Forecast', icon: '📐',
        title: `${storeName(loc)} — forecast calibration gap`,
        detail: `${r.mape.toFixed(1)}% MAPE with nothing else flagged — operationally green, but the forecast itself may be broken.`,
        dollars: 0, loc, nav: 'forecast-audit',
      });
    }
  }
  return out;
}

// Integrity — a granted early-count exception (awareness that a store's EOM count was off standard
// process). `rows` = [{ loc, acceptedDate, approvedBy }].
export function countExceptions(rows = [], storeName = String) {
  return (rows || []).filter(Boolean).map(e => ({
    id: 'exc-' + e.loc, severity: 'info', category: 'Integrity', icon: '📅',
    title: `${storeName(e.loc)} — early-count exception granted`,
    detail: `EOM count accepted from an early count${e.acceptedDate ? ` (${e.acceptedDate})` : ''}${e.approvedBy ? ` · ${e.approvedBy}` : ''} — off standard process, logged.`,
    dollars: 0, loc: e.loc, nav: 'analytics',
  }));
}

// Integrity — pass-through for pre-computed flags (e.g. implausible recount-swing batches from the
// forensic scan / diagnosis). Each flag: { id?, loc, title, detail, dollars?, severity?, nav? }.
export function integrityFlags(flags = [], storeName = String) {
  return (flags || []).filter(Boolean).map(f => ({
    id: f.id || ('intg-' + f.loc), severity: f.severity || 'warn', category: 'Integrity', icon: '🔍',
    title: f.title || `${storeName(f.loc)} — integrity flag`,
    detail: f.detail || '', dollars: f.dollars || 0, loc: f.loc, nav: f.nav || 'analytics',
  }));
}

// Adapts buildBrief's per-store findings into feed items so buildBrief and this engine's
// other detectors can share ONE ranked list (the Needs Attention / Attention Now merge).
// buildBrief's findings already carry severity/category/icon/dollars/title/detail/loc —
// engine/finding-rules.js's attachFindingMeta attaches them (called from buildStore right
// after buildBrief returns), so this is reshaping, not re-deriving. `t:'ok'`/`t:'fc'` map to
// severity:'info' via T_TO_SEVERITY and are dropped here — a strength note or a forecast
// projection isn't something that needs attention.
// Coaching reviews due (#208) — items arrive PRE-BUILT in this exact shape from
// engine/coaching-loop.js's dueForReview()+toAttentionItem() (a separate, freely-importable
// module), so this stays a passthrough validator rather than duplicating that item-building
// logic here — keeps this file's imports to the one dependency-free alert-quality.js.
export function coachingReviewFeedItems(items = []) {
  return (items || []).filter(Boolean);
}

// `storeName` defaults to String (back-compat for any other caller) but every REAL caller as
// of this fix passes the app's real lookup — item 1, UI/UX review 2026-12-15: these items were
// the one source feeding "Needs You Today" with NO store identity at all ("CRITICAL — CASH
// INTEGRITY" on every affected card, indistinguishable from each other and from a different
// store's card with the same finding). Every other detector in this file already does
// `${storeName(loc)} — ...`; this just brings findings in line with that existing convention.
export function findingsToFeedItems(findings = [], nav = 'analytics', storeName = String) {
  return (findings || [])
    .filter(f => f && (f.severity === 'crit' || f.severity === 'warn'))
    .map(f => ({
      id: `finding-${f.loc}-${f.rule || f.title}`,
      loc: f.loc, severity: f.severity, category: f.category || 'Other', icon: f.icon || '•',
      title: f.loc != null ? `${storeName(f.loc)} — ${f.title}` : f.title,
      detail: f.detail, dollars: f.dollars || 0, nav,
      // Carried through so the card can say what the $ figure covers (a single day, never a
      // period total) and flag an input that looked implausible before any cap — see
      // finding-rules.js's attachFindingMeta.
      dollarBasis: f.dollarBasis || null, suspect: !!f.suspect,
      // Root-cause + evidence carried through for alert-quality.js (one card per store per cause; no
      // card on a thin/fallback/unverified number).
      rule: f.rule || null, basis: f.basis || null,
    }));
}

// Rank + cap. Severity desc, then |dollars| desc. No-silent-caps: a caller that hits the cap
// gets a console warning naming what was dropped, instead of items quietly vanishing — a
// flat top-N feels safe for a "top issues" list but would silently drop whole STORES from a
// store-grouped consumer (e.g. AttentionPanel), which is why callers that need every item
// pass an effectively unbounded max rather than relying on this to be forgiving.
export function rankAttention(items = [], { max = 15, label = 'rankAttention', preRanked = false } = {}) {
  const base = (items || []).filter(Boolean);
  const sorted = preRanked ? base : base
    .sort((a, b) => (SEV[b.severity] - SEV[a.severity]) || (Math.abs(b.dollars || 0) - Math.abs(a.dollars || 0)));
  if (sorted.length > max) {
    const dropped = sorted.slice(max);
    console.warn(`[Meridian] ${label} truncated ${dropped.length} item(s) at max=${max} — dropped: ` +
      dropped.map(d => `${d.loc || '—'}:${d.title || d.id}`).join(', '));
  }
  return sorted.slice(0, max);
}

// Group a feed into store buckets (worst finding first), for a store-grouped consumer
// (AttentionPanel — the Needs Attention merge, issue #115). Loc-less items (staleData,
// signalDecay) have nowhere to live here and are skipped — the caller pins those in a
// separate strip instead of dropping them. `normLoc` lets the caller normalize `item.loc`
// to match however `storesByLoc` was keyed (e.g. unpad, stripping a leading zero-pad).
export function groupAttentionByStore(items = [], storesByLoc = new Map(), normLoc = String) {
  const byLoc = new Map();
  for (const item of (items || [])) {
    if (item.loc == null) continue;
    const loc = normLoc(item.loc);
    const store = storesByLoc.get(loc);
    if (!store) continue;   // feed references a store outside the currently loaded set
    let bucket = byLoc.get(loc);
    if (!bucket) { bucket = { store, crits: [], warns: [] }; byLoc.set(loc, bucket); }
    if (item.severity === 'crit') bucket.crits.push(item);
    else if (item.severity === 'warn') bucket.warns.push(item);
  }
  return [...byLoc.values()]
    .map(x => ({ ...x, total: x.crits.length + x.warns.length, worst: x.crits[0] || x.warns[0] }))
    .sort((a, b) => b.crits.length - a.crits.length || b.warns.length - a.warns.length);
}

// Convenience aggregator. `briefFindings` is the flattened findings array across ALL stores
// (stores.flatMap(s => s.findings || [])) — adapted via findingsToFeedItems and merged in
// alongside the other detectors, so one ranked list contains everything either panel used to
// show separately.
export function buildAttentionFeed({ fobByStore, targetsByLoc, salesLY, dtRows, ageDays, visitStores, savedCorrelations, countExceptionRows, integrityItems, briefFindings, coachingItems, opportunityByStore, mapeRows, transferRows, erosionRows, csatOpportunities, gcLY, trafficRows, storeName = String, max = 15, onFireVolume } = {}) {
  const bySource = {
    staleData: staleData(ageDays),
    fobOutliers: fobOutliers(fobByStore || {}, storeName),
    fobOverTarget: fobOverTarget(fobByStore || {}, targetsByLoc || {}, storeName),
    opportunityAlerts: opportunityAlerts(opportunityByStore || [], storeName),
    transferOpportunities: transferOpportunities(transferRows || [], storeName),
    daypartErosionAlerts: daypartErosionAlerts(erosionRows || [], storeName),
    salesBehindLY: salesBehindLY(salesLY || [], storeName),
    gcBehindLY: gcBehindLY(gcLY || [], storeName),
    trafficDivergenceAlerts: trafficDivergenceAlerts(trafficRows || [], storeName),
    slowDT: slowDT(dtRows || [], storeName),
    visitRisk: visitRisk(visitStores || [], storeName),
    csatOpportunityAlerts: csatOpportunityAlerts(csatOpportunities || null, storeName),
    signalDecay: signalDecay(savedCorrelations || []),
    countExceptions: countExceptions(countExceptionRows || [], storeName),
    integrityFlags: integrityFlags(integrityItems || [], storeName),
    findingsToFeedItems: findingsToFeedItems(briefFindings || [], 'analytics', storeName),
    coachingReviews: coachingReviewFeedItems(coachingItems || []),
  };
  // Object.values on string keys preserves insertion order, so this is the exact same flat
  // list (and order) the old literal array-spread produced — byte-identical to callers.
  const items = Object.values(bySource).flat();
  // forecastCalibrationGap runs AFTER the rest of the feed, not folded into bySource above —
  // it needs to know what everything else already flagged per store (see its own header
  // comment), so it reads `items` rather than being independent like every detector before it.
  // Card req-1797365100007: the calibration-gap detector reads what the OTHER detectors flagged, so it
  // runs on the raw list first; then ONE usable-filter + dedupe (alert-quality.js) covers every source
  // before the cap, so no surface (Needs You Today, Needs Attention, the Brief's feed reads) sees two
  // cards for one store and cause, or a card built on a thin/fallback number.
  const withCalibrationGap = prepareAlerts(items.concat(forecastCalibrationGap(mapeRows || [], items, storeName)));
  // issue #143 — Insight Ledger step 0: measure real fire volume before building anything.
  // Optional, additive, off the critical path: every existing caller omits onFireVolume, so
  // it's undefined and this is a no-op — nothing about ranking/ordering/rendering changes.
  // Kept out of this engine file's own dependencies (no Supabase/blob-sync import here,
  // keeping attention-feed.js pure); the one caller that wires it in
  // (attention-now.js's useAttentionFeed) supplies engine/insight-ledger-measure.js's
  // recordFireVolume as this callback.
  if (onFireVolume) { try { onFireVolume(bySource, max); } catch { /* scaffolding, never breaks the feed */ } }
  // (b) dollars at stake, largest first -- the one ranking every feed consumer reads. rankAttention()
  // itself keeps its severity-first order for any caller that still wants it.
  return rankAttention(rankByDollars(withCalibrationGap), { max, label: 'buildAttentionFeed', preRanked: true });
}
