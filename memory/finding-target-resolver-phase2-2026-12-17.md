---
name: finding-target-resolver-phase2-2026-12-17
description: Phase 2 of the one target resolver (req-1797474900003) and the OSAT two-part bonus target (req-1797480000001), v6.231. What moved, which old paths were wrong, what was left.
metadata:
  type: finding
---

# Target resolver phase 2 + OSAT bonus target (2026-12-17, v6.231)

## OSAT (req-1797480000001)
`src/engine/osat-bonus-target.js`: effective target = max(yearly tOsat bar, BU average) from 2027. BU average = n-weighted
osat5 for the month across all stores (reuses `weightedAvg` from `supabase/functions/sage-chat/smg-agg.js`, the query_smg code).
Fallback to the bar with a visible reason when no rows for the month or fewer than 75% of the active roster is visible
(RLS-scoped users only receive their own stores). Wired in `autoPopulateKPIs` (osatTgt + osatTgtBasis) and `computeSegmentScores`;
shown in the Performance Review KPI cell and printed report. Not graded in Targets vs Actual (that panel excludes CSAT on purpose).

## Phase 2
`src/engine/official-targets.js` `officialTargetsForLoc(ds, loc, ymd?)` = mergeTargetsForDate + applyTargetOverrides.
Moved: tolMergedTarget (all callers), at-a-glance (5 sites), labor-tools (2), analytics allTargets, review-engine mergedTargetsForLoc.
Old paths wrong: panel `settings` never carries `targets` (App.js only sets it for buildStore), so `settings.targets || DEFAULT_TARGETS`
was always the built-in table; tolMergedTarget used whatever the session loaded (stale across month/year rollover, 3-peak OEPE
from 2027, no overrides). Proof: `src/__tests__/target-resolver-phase2-2026-12-17.test.js` (old chain copied verbatim, same fixtures).
Left: effectiveMonthlyTarget/effectiveYearlyTarget (date-keyed, deliberate default fill), getTargetsForDate (no caller), forecastDay `t`
reads in analytics/at-a-glance (only tGrowth), App.js mergedTargets (no overrides applied; owner call, below).

## Owner calls (2026-12-17, all yes) and follow-ups
- OSAT BU-average coverage rule stays at 75% of the active roster. **Planned follow-up (not built):** a server-side BU average
  (aggregate computed with full store visibility) so store-scoped users see the real figure instead of the 82% bar fallback.
- OSAT bar = the store's yearly `tOsat`; 82% only when blank.
- App.js `mergedTargets` now builds from `officialTargetsForLoc` (date-keyed merge + scoped `target_overrides`, never bonus), so
  store scores/findings reflect an accepted override and every screen agrees. No override = identical numbers
  (`src/__tests__/app-merged-targets-overrides-2026-12-17.test.js`). No large arrays are copied or retained at startup: one small object spread per store.
