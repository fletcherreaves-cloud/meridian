// @ts-nocheck
// OEPE windows: every OEPE figure is graded against the target of its OWN window (card req-1797474900009,
// owner rule D7: every target is valid, none replaces another).
//
//   pk1 7-9am | pk2 11am-2pm | pk3 5-7pm   -> yearly per-peak targets (resolver lens 'peak', 'oepe.pkN')
//   peaks3  "3 peaks"                        -> yearly "OEPE w/o Parked (3 peaks)" (lens 'peak', bare 'oepe')
//   day     "total day"                      -> yearly total-day target (lens 'day')
//   bonus   "Open-to-11pm"                   -> yearly bonus OEPE (lens 'bonus')
//
// All lookups go through resolveTarget. Dates before OEPE_WINDOW_TARGETS_FROM have no per-peak targets, so a
// single peak gets NO grade there (null), never the 3-peak or total-day value. The 3-peak and total-day windows
// keep the caller's legacy flat target before that date (today's behavior).

import { resolveTarget } from './target-resolver.js';
import { OEPE_WINDOW_TARGETS_FROM } from './targets-by-date.js';

export { OEPE_WINDOW_TARGETS_FROM };

export const OEPE_WINDOWS = {
  pk1:    { label: '7-9am',        metric: 'oepe.pk1', lens: 'peak',  slice: 'breakfast' },
  pk2:    { label: '11am-2pm',     metric: 'oepe.pk2', lens: 'peak',  slice: 'lunch' },
  pk3:    { label: '5-7pm',        metric: 'oepe.pk3', lens: 'peak',  slice: 'dinner' },
  peaks3: { label: '3 peaks',      metric: 'oepe',     lens: 'peak' },
  day:    { label: 'total day',    metric: 'oepe',     lens: 'day' },
  bonus:  { label: 'Open-to-11pm', metric: 'oepe',     lens: 'bonus' },
};

const SLICE_TO_WINDOW = { breakfast: 'pk1', lunch: 'pk2', dinner: 'pk3' };
export function oepeWindowForSlice(slice) {
  return SLICE_TO_WINDOW[String(slice || '').toLowerCase()] || null;
}

// Rows the resolver wants: { [year]: { [loc]: row } }.
export function yearlyDataFor(ds) {
  const idx = ds && ds.allYearlyTargets;
  if (idx && Object.keys(idx).length) return idx;
  if (ds && ds.targets && ds.targetsYear != null) return { [ds.targetsYear]: ds.targets };
  return {};
}

// Target for one OEPE window on one date. `legacy` is the caller's old flat target (merged tOepe), used only for
// the 'day' and 'peaks3' windows on dates before the per-window targets exist, or for a store with no yearly row.
// Returns { value, window, windowLabel, source, graded, note }.
export function oepeTarget({ ds, loc, ymd, window, legacy = null, yearly = null }) {
  const w = OEPE_WINDOWS[window];
  const out = { value: null, window, windowLabel: w ? w.label : '', source: null, graded: false, note: '' };
  if (!w) { out.note = 'unknown window'; return out; }
  const data = { yearly: yearly || yearlyDataFor(ds), overrides: ds && ds.targetOverrides };
  const wantsYearly = w.lens === 'bonus' || String(ymd || '') >= OEPE_WINDOW_TARGETS_FROM;
  if (wantsYearly) {
    const r = resolveTarget(loc, ymd, w.metric, w.lens, data);
    if (r.basis.yearlyRow) {
      out.value = r.value; out.source = r.source || 'yearly';
      out.graded = r.value != null && r.value > 0;
      if (!out.graded) out.note = 'blank yearly target';
      return out;
    }
  }
  if ((window === 'day' || window === 'peaks3') && Number(legacy) > 0) {
    out.value = Number(legacy); out.source = 'legacy'; out.graded = true; return out;
  }
  out.note = w.lens === 'peak' && window.startsWith('pk') ? 'no per-peak target for this date' : 'no target';
  return out;
}

// Lower is better. null = not graded (no actual or no target for THIS window).
export function gradeOepe(actual, target) {
  const a = Number(actual), t = target && typeof target === 'object' ? target.value : target;
  if (!(a > 0) || !(Number(t) > 0)) return null;
  return a <= Number(t);
}

// One call for a screen: names the window, finds ITS target, grades the actual against it.
export function gradeOepeResult({ ds, loc, ymd, window, actual, legacy = null, yearly = null }) {
  const t = oepeTarget({ ds, loc, ymd, window, legacy, yearly });
  return { ...t, actual: Number(actual) > 0 ? Number(actual) : null, ok: gradeOepe(actual, t) };
}

export function oepeWindowText(window) {
  const w = OEPE_WINDOWS[window];
  return w ? w.label : '';
}
