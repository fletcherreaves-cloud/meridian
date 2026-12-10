// @ts-nocheck
export default {version:'6.038', date:'2026-12-10', changes:[
  'Back arrow now actually goes back (owner ask: "when clicking the back arrow in app can we ' +
  'wire it to always go right back to the previous panel the user was on rather than straight to ' +
  'home"). Every close/back handler in App.js was hardcoded to the same destination regardless of ' +
  'where the user actually came from — measured 74 separate `onClose:()=>goRoute(null)`/' +
  '`onBack:()=>goRoute(null)` call sites across the route-panel switch, plus 8 more with the same ' +
  'shape but an extra one-shot "init" state clear (perf-reviews, EOM Dashboard, Above-Store, ' +
  'Events, FOB Analysis, Visit Readiness, Weekly Count Status, SMG VOICE), plus Store Dashboard\'s ' +
  '`onBack` (hardcoded to `setView(\'district\')` no matter whether the user actually arrived from ' +
  'District/Org/Patch view or drilled in from inside a route panel — a dozen+ call sites reach ' +
  'goStore()).' +
  ' New: a real in-app back-navigation stack, separate from (and additive alongside) routing.js\'s ' +
  'own browser-history mechanism, which stays exactly as narrowly scoped to panel-registry.js\'s ' +
  'route:true ids as before — this stack covers every destination App.js renders, not just that ' +
  'subset. The stack mechanism itself is framework-free (new `src/app/nav-history.js`, directly ' +
  'unit-tested: push/pop, consecutive-duplicate dedupe, a 50-entry cap, the latest-closure ' +
  'contract, and the empty-stack fallback to home) so it is testable without mounting the ~6300-' +
  'line App component, which has no mount precedent anywhere in this suite. App.js snapshots a ' +
  '"destination" as view + routePanel + selStore plus every lifted tab/scope state a panel reads ' +
  'on open (schedTab, planningTab, crewTab, signalsTab, forecastReportsTab, perfReviewsEntry, ' +
  'eomInitialMode/Store, aboveStoreInit, eventsView, calInitScope, fobAnalysisInitialMode, ' +
  'rankingDefault, leaderboardMode, briefScope, visitReadyInit, weeklyCountStatusInit, ' +
  'smgVoiceInit, tqInitialType) so restoring one looks exactly like it did when the user left — ' +
  'landing back on Scheduling Hub\'s Retention tab, not its default tab, if that is genuinely ' +
  'where they were.' +
  ' goRoute(id) now pushes the prior destination itself whenever id is truthy (opening something), ' +
  'so every one of its ~100 existing "open" call sites across App.js picked up the push for free, ' +
  'no per-call-site change needed; goStore() does the same. The two raw `setView(...)` call sites ' +
  'that bypass both — shell.js\'s sidebar Home/District View nav items, and AtAGlance\'s onNav ' +
  '\'district\' branch — now push explicitly via a new `pushDestination` prop/closure, same ' +
  'contract. All 74+8 close handlers and Store Dashboard\'s onBack now call the new shared ' +
  '`goBack()`, which pops the stack and restores the popped destination, or falls back to the ' +
  'exact prior "go home" behavior on an empty stack (fresh load, a deep link, a notification/SAGE ' +
  'open with no real prior destination) — never a crash, never a blank screen. Two call sites were ' +
  'deliberately left on their original behavior rather than converted: the "fob-eom" → ' +
  '"fob-analysis" same-tick id-substitution redirect (never a real navigation the user took — ' +
  'pushing it would leave a dead stack entry that re-triggers the same redirect, and pushes ' +
  'another, every time it was ever restored) now bypasses goRoute entirely rather than push; and ' +
  'the Escape-key "universal escape hatch" keeps its original `goRoute(null)` (go straight home) ' +
  'rather than goBack() — it is explicitly a stuck-modal panic exit ("Escape always closes every ' +
  'modal, full stop"), not considered back-navigation, and changing it risks that guarantee. The ' +
  'mf:error-go-home reset also clears the stack (`navHistory.clear()`) — whatever the user was ' +
  'doing when a forced reset fired is exactly what is suspect, so back afterward lands on the ' +
  'fresh Home it just reset to, not a replay of the errored trail. The dozen+ existing ' +
  '`goRoute(null);goStore(loc[,tab])` / `goStore(s);goRoute(null)` combo call sites (DateRangeReport, ' +
  'FOB Analysis, ForecastExceptions, AttentionPanel, LeaderboardPanel, DeliveryMixPanel, Reports ' +
  'Hub\'s subscription launcher) needed no code change at all — goStore\'s own push reads that ' +
  'render\'s closure state regardless of which of the two calls runs first in the same handler, so ' +
  'it always captures the real prior destination correctly.' +
  ' Tests: src/__tests__/nav-history.test.js (12 tests, the stack mechanism in isolation) + ' +
  'src/__tests__/app-nav-history-flow.test.js (7 tests, real call sites: the actual AppSidebar ' +
  'component\'s Home/District nav items pushing via the real pushDestination prop, plus an App.js-' +
  'shaped harness — goRoute/goStore/goBack bodies copied verbatim from App.js\'s own definitions, ' +
  'not reimplemented — exercising District → open a report → back → District (not Home), and a ' +
  'route panel → drill into Store Dash → back → that same route panel). Full vitest suite green. ' +
  'npm run build clean, eager-payload budget 787.34 KB of 850 KB (baseline 786.60 KB — the ' +
  '~0.7 KB delta is nav-history.js itself, in the eager entry chunk since App.js imports it ' +
  'statically). Merged onto origin/main\'s stores→scopedStores location-scoping fix and its ' +
  'weeklyCommittedLocs refresh-callback fix (both landed as v6.035/v6.036 while this was in ' +
  'flight) — every one of this change\'s converted onClose/onBack call sites kept whichever ' +
  '`stores` prop value that fix assigned it; only the navigation function changed.',
]}
