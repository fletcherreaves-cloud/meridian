// @ts-nocheck
export default {version:'6.101', date:'2026-12-13', changes:[
  'Panel Readiness triage (Batch 5) — Custom Report Builder: ReportShell\'s LocationSelector '
  + 'was a single-pick flat dropdown (no multi-select), the one holdout against the '
  + 'cascading/multi-select (grouped-by-state multi-select + "+ Add group" quick-pick) pattern '
  + 'dozens of other panels already use. Added an opt-in `locationMulti` prop to ReportShell '
  + '(default false, every other ReportShell consumer — Loss Prevention Summary, Targets vs '
  + 'Actual, Item Velocity, etc. — unchanged); Custom Report Builder turns it on. '
  + 'reportScopeLabel also gained a "Custom (N stores)" label for a multi-selection, which used '
  + 'to fall through to "AllStores".',
  'Pay Rate History: added a real date-range selector ("Crew Window": 4/12/26/52 weeks) — the '
  + 'crew lookback was a hardcoded 12 weeks with no UI control at all. Also fixed the owner\'s '
  + '"flagged slow to load" report: measured directly against production, loadLifeLenzShiftPay '
  + 'pulled ALL 70,262 rows of lifelenz_shift_pay unconditionally on every panel open, 1000/page '
  + 'via fetchAll\'s SEQUENTIAL pagination — ~71 round trips, one at a time. Switched to '
  + '_pagedParallel (the same proven fix already used by qsr_fob/labor_rows/peaks_rows/etc.) — '
  + 'fans the same pages out concurrently instead of serially. A true date-bounded fix was '
  + 'considered and rejected by measurement, not guessed away: lifelenz_shift_assignments has '
  + '118,557 rows and 72,431 of them fall inside just the default 12-week window, so a '
  + 'shift_id-scoped filter would be nearly the whole table restated as a query string — noted '
  + 'as the real remaining perf question (needs a denormalized date column or a server-side '
  + 'join) rather than papered over. Also scoped loadLifeLenzShiftPay/loadLifeLenzShiftAssignments '
  + 'to the panel\'s own already-RBAC-scoped `stores` list.',
  'Market Intelligence (features/location-intel.js): the Avg Daily Sales / Est. Annual Revenue '
  + 'headline figures came from a hardcoded 42-day trailing window with no UI control and only a '
  + 'generic "recent 6 weeks" caption. Added a real window-length selector (2/4/6/13/26 weeks) '
  + 'and replaced the generic caption with the actual date span of the rows behind the figure '
  + '(reusing at-a-glance.js\'s own spanTagInfo helper, per this file\'s "state the represented '
  + 'date/timeframe" pattern showing up a third time).',
]}
