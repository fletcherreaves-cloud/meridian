// @ts-nocheck
// The one "official targets for this store on this business day" lookup (card req-1797474900003, phase 2).
//
//   officialTargetsForLoc(ds, loc, ymd?)  ->  flat target object, same shape every legacy screen reads (tOepe, tTpph, ...)
//
// = DEFAULT_TARGETS < yearly row of the date's YEAR < monthly row of the date's MONTH (targets-by-date.js's
//   mergeTargetsForDate, the date-keyed merge phase 1 introduced), then the scoped target_overrides for that month
//   (never bonus fields). `ymd` defaults to the current 4am business day. This is exactly what Performance Review's
//   mergedTargetsForLoc and App.js's mergedTargets already resolve; screens that used their own copy of the chain
//   (tolMergedTarget, Home's `settings.targets || DEFAULT_TARGETS`) now call this instead, so one store/day has one answer.
import { DEFAULT_TARGETS } from '../constants.js';
import { mergeTargetsForDate, targetsDateNow } from './targets-by-date.js';
import { applyTargetOverrides } from './target-overrides.js';

export function officialTargetsForLoc(ds, loc, ymd) {
  const L = String(parseInt(String(loc == null ? '' : loc), 10) || loc);
  const d = ymd || targetsDateNow();
  const base = mergeTargetsForDate(ds, L, d, DEFAULT_TARGETS[L] || {});
  return applyTargetOverrides(base, ds && ds.targetOverrides, L, d);
}
