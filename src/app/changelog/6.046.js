// @ts-nocheck
export default {version:'6.046', date:'2026-12-10', changes:[
  '**The Huddle, Phase 2 — Pre-Warn + Cross-Role Relay (task #125/#128, decision card dec-huddle-' +
  'phase2-2026-12-05).** Pre-Warn: a per-scope rolling flag history (accumulated day by day from ' +
  'real "✨ Huddle" clicks, `user_settings`) now feeds a same-weekday pattern detector -- "this ' +
  'store has been flagged for X on N of the last M Fridays" -- surfaced as a real, forward-' +
  'looking fact inside the SAME AI-generated note (no push/notification delivery yet; that stays ' +
  'gated on Movers Alerts re-enabling and the separate schedule-aware timing question, neither ' +
  'touched here). Its confidence threshold is proposed, not guessed: reuses Signals Scanner\'s ' +
  'own effect-size floor (0.35) and FDR alpha (0.05) verbatim, via an exact one-sided binomial ' +
  'tail test + Benjamini-Hochberg correction across every pattern tested, requiring BOTH to fire ' +
  '-- same AND, not OR, Scanner\'s own "✓ confirmed" badge requires. Full numeric reasoning: ' +
  'memory/plan-huddle-pre-warn-relay-2026-12-10.md.',
  '**Cross-Role Relay**: a district/patch-altitude note\'s own top flagged stores (and count-' +
  'cycle "save" wins) now hand a ready-to-deliver talking point DOWN to the next altitude\'s own ' +
  'huddle note -- "District flagged Ardmore-Broadway for 19 drawer opens -- worth a direct ' +
  'conversation this week" lands inside that store\'s own Area Supervisor\'s next note, loc-' +
  'scoped (no new supervisor-assignment lookup needed). Reuses the existing Recommendation ' +
  'Accuracy Ledger (`recommendation_ledger`, `source:\'huddle_relay\'`) rather than a parallel ' +
  'mechanism -- verified it genuinely fits before committing to that call. A small "✓ Mark ' +
  'handled" action closes the loop (same `status:\'accepted\'` transition The Save\'s own accept/' +
  'override flow already uses); an un-acted-on item simply ages out after 14 days rather than ' +
  'being consumed on first view, per the owner\'s own answer. No new tables, no DDL.',
  '61 new/updated tests (14 in a new huddle-pre-warn-2026-12-10.test.js, the rest extending ' +
  'huddle-narrative-2026-11-08.test.js -- 47 tests in that file now, including real wired-level ' +
  'coverage against the actual CuratedHomePanel/HuddleNarrative, not just the pure engine). Also ' +
  'fixed a real pre-existing cross-test localStorage leak found while adding these (one earlier ' +
  'test in that file set an operator-group key and never cleared it, silently changing every ' +
  'later test\'s resolved huddle scope).',
]}
