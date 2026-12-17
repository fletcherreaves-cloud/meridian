// @ts-nocheck
// White-screen incident 2026-12-17: computeEventFactors allocated ~1.2 GB of garbage per call (Date - Date per comparison, filter/map/sort
// per event) and ran on every ds flush; on owner-sized data the JS heap peaked past 1.4 GB and the tab was killed.  Output must stay
// byte-identical (reference copy of the ORIGINAL implementation below), and an unchanged input must not be recomputed.
import { describe, it, expect, vi } from 'vitest';
import { computeEventFactors } from '../utils/events.js';

// -- the original implementation (pre-fix), same behavior --
function reference(ds, userEvents) {
  const factors = {};
  const byLoc = {}, byLocDow = {};
  for (const r of ds.laborRows) {
    if (!r) continue;
    (byLoc[r.loc] || (byLoc[r.loc] = [])).push(r);
    if (r.sales > 0) { const k = r.loc + '|' + r.date.getDay(); (byLocDow[k] || (byLocDow[k] = [])).push(r); }
  }
  for (const [loc, evMap] of Object.entries(userEvents || {})) {
    if (!evMap) continue;
    const typeImpacts = {}; const locRows = byLoc[loc] || [];
    for (const [dk, ev] of Object.entries(evMap)) {
      const dateObj = new Date(dk + 'T12:00:00Z');
      const laborRow = locRows.find(r => Math.abs(r.date - dateObj) < 86400000 * 1.5);
      if (!laborRow || !laborRow.sales || laborRow.sales <= 0) continue;
      const dow = dateObj.getDay(); const dowRows = byLocDow[loc + '|' + dow] || [];
      const baselines = dowRows.filter(r => Math.abs(r.date - dateObj) > 7 * 86400000).map(r => r.sales).sort((a, b) => a - b);
      if (baselines.length < 4) continue;
      const trim = Math.max(1, Math.floor(baselines.length * .1));
      const mean = baselines.slice(trim, baselines.length - trim).reduce((a, b) => a + b, 0) / (baselines.length - 2 * trim);
      if (mean <= 0) continue;
      const impact = (laborRow.sales - mean) / mean;
      const types = (ev.tags && ev.tags.length) ? ev.tags.map(t => t.type) : [ev.type || 'other'];
      for (const t of types) { (typeImpacts[t] || (typeImpacts[t] = [])).push(impact); }
    }
    factors[loc] = {};
    for (const [t, impacts] of Object.entries(typeImpacts)) {
      if (impacts.length < 2) continue;
      const sorted = [...impacts].sort((a, b) => a - b); const mid = Math.floor(sorted.length / 2);
      factors[loc][t] = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }
  }
  return factors;
}

function synth(nLocs, days, nEvents) {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const laborRows = []; const userEvents = {}; const base = new Date(2025, 0, 1, 12);
  for (let l = 0; l < nLocs; l++) {
    const loc = String(1000 + l);
    for (let d = 0; d < days; d++) { const date = new Date(base); date.setDate(base.getDate() + d); laborRows.push({ loc, date, sales: d % 17 === 0 ? 0 : 1000 + Math.round(rnd() * 900) }); }
    userEvents[loc] = {};
    for (let e = 0; e < nEvents; e++) {
      const dd = new Date(base); dd.setDate(base.getDate() + Math.floor(rnd() * days));
      const dk = dd.toISOString().slice(0, 10);
      userEvents[loc][dk] = e % 3 ? { type: ['holiday', 'weather', 'sports'][e % 3] } : { tags: [{ type: 'holiday' }, { type: 'sports' }] };
    }
  }
  return { ds: { laborRows }, userEvents };
}

describe('computeEventFactors -- same numbers as the original', () => {
  it('matches the reference exactly (varied events, zero-sales days, tag arrays)', () => {
    const { ds, userEvents } = synth(6, 420, 60);
    const got = computeEventFactors(ds, userEvents), want = reference(ds, userEvents);
    expect(Object.keys(want).length).toBe(6);
    expect(JSON.stringify(got)).toBe(JSON.stringify(want));
    expect(Object.values(want).some(f => Object.keys(f).length > 0)).toBe(true); // not a vacuous comparison
  });
  it('empty / missing inputs behave as before', () => {
    expect(computeEventFactors(null, {})).toEqual({}); expect(computeEventFactors({ laborRows: [] }, null)).toEqual({});
    expect(computeEventFactors({ laborRows: [] }, { a: { '2025-01-05': { type: 'holiday' } } })).toEqual({ a: {} });
  });
});

describe('computeEventFactors -- does not recompute for an unchanged input', () => {
  it('a second call over the same arrays (new ds object, as every flush makes) reuses the work; a replaced array recomputes', () => {
    const { ds, userEvents } = synth(4, 300, 40);
    const a = computeEventFactors(ds, userEvents);
    const spy = vi.spyOn(Array.prototype, 'sort');
    const b = computeEventFactors({ ...ds }, userEvents);
    const sortsOnReuse = spy.mock.calls.length; spy.mockClear();
    expect(JSON.stringify(b)).toBe(JSON.stringify(a)); expect(b).not.toBe(a); // copies: the closure pass mutates
    computeEventFactors({ laborRows: ds.laborRows.slice() }, userEvents);       // a replaced array = new data
    const sortsOnRecompute = spy.mock.calls.length; spy.mockRestore();
    expect(sortsOnReuse).toBeLessThan(sortsOnRecompute);
  });
  it('a grown laborRows (same array pushed in place) is not served stale', () => {
    const { ds, userEvents } = synth(2, 200, 30);
    computeEventFactors(ds, userEvents);
    const loc = Object.keys(userEvents)[0]; const dk = Object.keys(userEvents[loc])[0];
    ds.laborRows.push({ loc, date: new Date(dk + 'T12:00:00Z'), sales: 99999 });
    expect(JSON.stringify(computeEventFactors(ds, userEvents))).toBe(JSON.stringify(reference(ds, userEvents)));
  });
});
