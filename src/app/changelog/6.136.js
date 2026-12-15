// @ts-nocheck
export default {version:'6.136', date:'2026-12-15', changes:[
  'UI/UX review (automated screen-by-screen pass, 2026-12-15) — three signal-correctness bugs '
  + 'fixed, each measured against the real component, not just reasoned about.',
  '"Needs You Today": every finding-driven card (cash integrity among them) rendered with NO '
  + 'store name at all — findingsToFeedItems() was the one detector in attention-feed.js that '
  + 'never prefixed `${storeName(loc)} — ...` the way every sibling detector already does, so '
  + 'two different stores\' identical finding ("CRITICAL — CASH INTEGRITY") were indistinguishable. '
  + 'Fixed at the source (attention-feed.js), not by patching the one card — every finding-driven '
  + 'card on the tile now carries its store\'s name. Also added: the cashOS/tRedAfter/overtime/'
  + 'labor/tpph/oepe/floor-management dollar figures are tagged dollarBasis:\'day\' (a single '
  + 'graded day\'s $ at stake, never a period total) and the card now says "/day" instead of a '
  + 'bare, scope-ambiguous number; and cashOS\'s dollar calc is sanity-capped at 50% of the '
  + 'store\'s own daily sales with a visible "⚠ unverified" flag when the underlying % looked '
  + 'implausible (the live $160,224-at-one-store case) — a presentation-layer safeguard, not a '
  + 'fix to the upstream parser (separate, parallel dispatch).',
  'Momentum Watch (SwingAlarm.js) headlined a sales/guest-count GAIN (e.g. +22.1%/+16%) with the '
  + 'sentence "guest count fell faster than sales" and a falling (📉) icon — both wrong-signed. '
  + 'swing-detect.js\'s KIND_LABEL carried no direction (same wording for an up swing as a down '
  + 'one); new `kindLabel(kind, direction)` fixes the sentence, and the banner now reuses the '
  + 'worst pending item\'s own (already-correct) icon instead of a hardcoded 📉. Also now shows '
  + 'the swing\'s date range in the banner row.',
  'Wrong-signal icons/badges: the Store Leaderboard\'s bottom-3 (worst-performing) rows got gold/'
  + 'silver/bronze medals too — `rank<3` was true for every row in BOTH 3-row lists, not just the '
  + 'top one; now medals are reserved for the top list and the bottom list gets a plain ↓. '
  + 'District View\'s StoreCard put a 🏆 next to every store\'s name whenever `hasRecords` was '
  + 'true, which in practice is true for nearly every store (any store with sales history has an '
  + 'all-time-best day by definition) — including stores flagged crit/warn in the same card; '
  + 'dropped (the real Records tab/drill-down is unaffected). At A Glance\'s Intelligence Summary '
  + '"Sales (Period)"/"Guest Count (Period)" rows forced a green "▲ On Track" the moment any data '
  + 'existed, even with the vs-LY/target comparison explicitly disabled — "On Track" is a verdict '
  + 'against a target and must not render with nothing to grade against; now shows no status at '
  + 'all for a bare period total.',
  'Inconsistent number formats (item 5 partial): At A Glance\'s "Sales (Period)" row and the '
  + 'weekly-trend chart showed a $ total as `(n/1000).toFixed(0)+\'K\'` — no decimal, no comma '
  + 'inside the number, and inconsistent with the Store Leaderboard\'s full "$1,677,178" on the '
  + 'same screen. New shared `fmtCompact$` (src/utils/fmt.js) — one decimal on K/M always, full '
  + 'commas under $1,000, a real minus sign (never parens) for negative — applied everywhere '
  + 'at-a-glance.js was doing this locally. Scoped to this file\'s callers, not an app-wide '
  + 'rollout of every ad-hoc $ formatter.',
  '26 new tests across 3 new files, each rendering the real component (StoreCard, SwingAlarm, '
  + 'AtAGlance) end to end, not just the underlying pure helper — a revert of either half (engine '
  + 'or wiring) fails the test, per this repo\'s "would this verification still pass if reverted" '
  + 'rule.',
]}
