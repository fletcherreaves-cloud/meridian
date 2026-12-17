// @ts-nocheck
import { priceChangeEvents } from '../engine/price-events.js';
import { CLOSURE_EVENT_TYPES, computeClosureImpact, summarizeClosureFactor } from '../engine/competitive-closure.js';

// Dispatch20 addendum, 2026-08-18 — forecast models calibrated straight through repricing
// weeks: computeEventFactors only ever saw hand-entered/org-sourced calendar events, so a
// real district price round (e.g. 2026-06-13/06-26, 14 + 13 stores) was invisible to it —
// its sales step got averaged into "ordinary" trailing data instead of being recognized as
// its own event type. Merges auto-detected price-change events (from ds.pmixRows via
// src/engine/price-events.js) into the userEvents shape ON THE WAY IN, additively — a real
// hand-entered event on the same date keeps its own tags AND gains 'price_change' alongside
// them, never replaced. No-op (byte-identical to the un-augmented map) when ds.pmixRows is
// absent or empty, so every existing caller/test without product-mix data is unaffected.
function _withPriceEvents(ds, userEvents) {
  if (!ds || !ds.pmixRows || !ds.pmixRows.length) return userEvents;
  const events = priceChangeEvents(ds.pmixRows);
  if (!events.length) return userEvents;
  const out = {};
  for (const [loc, evMap] of Object.entries(userEvents || {})) out[loc] = { ...evMap };
  for (const e of events) {
    if (!out[e.loc]) out[e.loc] = {};
    const existing = out[e.loc][e.date];
    if (existing) {
      const tags = existing.tags && existing.tags.length ? existing.tags.slice() : [{ type: existing.type || 'other' }];
      if (!tags.some(t => t.type === 'price_change')) tags.push({ type: 'price_change' });
      out[e.loc][e.date] = { ...existing, tags };
    } else {
      out[e.loc][e.date] = {
        type: 'price_change', tags: [{ type: 'price_change' }],
        label: `Price change (${e.itemsChanged} item${e.itemsChanged === 1 ? '' : 's'})`,
        synthetic: true, itemsChanged: e.itemsChanged, meanStepPct: e.meanStepPct,
      };
    }
  }
  return out;
}

// ── Memory (2026-12-17, white-screen incident) ───────────────────────────────────────────────────────────────────────────
// Profiled on owner-sized data (production build, CDP allocation sampling): the per-event `Date - Date` comparisons below
// (valueOf -> a fresh heap number per subtraction) plus a filter/map/sort per event allocated ~1.2 GB of short-lived garbage
// PER CALL, and the call ran again on every ds flush (At a Glance's weekProjections memo, Analytics, Projections).  V8 cannot
// collect that fast enough on a phone: the JS heap peaked past 1.4 GB and the tab was killed (white screen / "Aw, Snap" code 5).
// Two changes, output byte-identical (dispatch-event-factors-memory-2026-12-17.test.js compares against the original):
//  1. numeric timestamps + typed-array baselines instead of Date subtraction and filter/map/sort chains (no per-comparison
//     allocation);
//  2. the naive (non-closure) factors are memoised on the INPUT REFERENCES (ds.laborRows, userEvents, ds.pmixRows): a ds flush
//     that did not replace those arrays reuses them.  The closure pass (_applyClosureFactors) reads other ds streams, so it is
//     NOT cached -- it still runs every call, on a copy.
const _DAY = 86400000;
let _naiveCache = null; // { labor, events, pmix, factors } -- last call only: one entry, no growth
function _naiveEventFactors(ds, userEvents) {
  const merged = _withPriceEvents(ds, userEvents);
  const byLoc = {}, byLocDow = {};
  for (const r of ds.laborRows) {
    if (!r) continue;
    const t = r.date.getTime();
    (byLoc[r.loc] || (byLoc[r.loc] = { t: [], s: [] })).t.push(t);
    byLoc[r.loc].s.push(r.sales);
    if (r.sales > 0) {
      const k = r.loc + '|' + r.date.getDay();
      (byLocDow[k] || (byLocDow[k] = { t: [], s: [] })).t.push(t);
      byLocDow[k].s.push(r.sales);
    }
  }
  const factors = {};
  for (const [loc, evMap] of Object.entries(merged || {})) {
    if (!evMap) continue;
    const typeImpacts = {};
    const lr = byLoc[loc];
    for (const [dk, ev] of Object.entries(evMap)) {
      const dateObj = new Date(dk + 'T12:00:00Z');
      const T = dateObj.getTime();
      let sales = 0, found = false;
      if (lr) for (let i = 0; i < lr.t.length; i++) { if (Math.abs(lr.t[i] - T) < _DAY * 1.5) { sales = lr.s[i]; found = true; break; } }
      if (!found || !sales || sales <= 0) continue;
      const dow = dateObj.getDay();
      const dr = byLocDow[loc + '|' + dow];
      if (!dr) continue;
      let n = 0;
      for (let i = 0; i < dr.t.length; i++) if (Math.abs(dr.t[i] - T) > 7 * _DAY) n++;
      if (n < 4) continue;
      const base = new Float64Array(n); let j = 0;
      for (let i = 0; i < dr.t.length; i++) if (Math.abs(dr.t[i] - T) > 7 * _DAY) base[j++] = dr.s[i];
      base.sort(); // typed-array sort is numeric ascending -- the same order as sort((a,b)=>a-b)
      const trim = Math.max(1, Math.floor(n * .1));
      let sum = 0; for (let i = trim; i < n - trim; i++) sum += base[i];
      const mean = sum / (n - 2 * trim);
      if (mean <= 0) continue;
      const impact = (sales - mean) / mean;
      const types = (ev.tags && ev.tags.length) ? ev.tags.map(t => t.type) : [ev.type || 'other'];
      for (const t of types) {
        if (!typeImpacts[t]) typeImpacts[t] = [];
        typeImpacts[t].push(impact);
      }
    }
    factors[loc] = {};
    for (const [t, impacts] of Object.entries(typeImpacts)) {
      if (impacts.length < 2) continue;
      const sorted = [...impacts].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      factors[loc][t] = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }
  }
  return { factors, merged };
}

function computeEventFactors(ds, userEvents) {
  if (!ds || !ds.laborRows || !userEvents) return {};
  let hit = _naiveCache;
  if (!(hit && hit.labor === ds.laborRows && hit.n === ds.laborRows.length && hit.events === userEvents && hit.pmix === ds.pmixRows)) {
    const { factors, merged } = _naiveEventFactors(ds, userEvents);
    hit = _naiveCache = { labor: ds.laborRows, n: ds.laborRows.length, events: userEvents, pmix: ds.pmixRows, factors, merged };
  }
  const factors = {};
  for (const loc of Object.keys(hit.factors)) factors[loc] = { ...hit.factors[loc] }; // _applyClosureFactors mutates
  _applyClosureFactors(ds, hit.merged, factors);
  return factors;
}

// ── Closure events (comp_closure / own_closure) get the control-group-corrected
// calc, not the single-store trimmed-DOW-mean one above ── 2026-09-30 dispatch:
// that naive calc measured Holdenville's Sonic closure at +22.5%, but 7 district
// control stores with no competitor event ran +11.3% hot over the same window on
// the identical method — a seasonal artifact the naive calc has no way to net
// out. src/engine/competitive-closure.js does, via difference-in-differences
// against a synthetic control group. Scoped to ONLY these two event types —
// every other type (weather, holidays, sports, etc.) keeps the calc above,
// which is the right tool for a single-day event that hits every store the same
// way; a closure is different because it's long-running and easily confounded
// with whatever the rest of the district was doing in that window.
// Fails soft by design: any store/type this can't confidently measure (too few
// same-state controls, a contaminated control pool, thin pre-period data, or a
// low-confidence fit) is simply left at the naive calc above rather than
// overridden with a shakier number — never throws out of computeEventFactors.
function _applyClosureFactors(ds, userEvents, factors) {
  for (const [loc, evMap] of Object.entries(userEvents || {})) {
    if (!evMap || !factors[loc]) continue;
    for (const type of CLOSURE_EVENT_TYPES) {
      const days = Object.entries(evMap).filter(([, ev]) => {
        const types = (ev.tags && ev.tags.length) ? ev.tags.map(t => t.type) : [ev.type || 'other'];
        return types.includes(type);
      }).map(([dk]) => dk);
      if (days.length < 7) continue; // a single-day comp_closure tag isn't what this engine is for
      const sorted = days.sort();
      try {
        const result = computeClosureImpact(ds, {
          loc, startDate: sorted[0], endDate: sorted[sorted.length - 1], userEvents,
        });
        if (result.ok && result.summary.confidence !== 'low') {
          factors[loc][type] = summarizeClosureFactor(result);
        }
      } catch { /* leave the naive factor in place */ }
    }
  }
}

export { computeEventFactors, _withPriceEvents };
