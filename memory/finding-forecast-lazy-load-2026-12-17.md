# Finding: the "forecast" chunk was 75% Knowledge Base text (2026-12-17, v6.243)

**Ask:** get the forecast engine out of the eager startup payload (850 KB gz budget; main sat at 848.61 KB, held PRs failing at ~850.1).

**Measured, not assumed.** `src/engine/forecast.js` (3118 lines) was the `forecast-*.js` chunk (138.49 KB gz). It was not mostly forecast math:
- `KB_ARTICLES` + `mdToNodes` + `KnowledgeBasePanel` + `InfoIcon` were lines ~1174-2462, **~121 KB of the file's 162 KB standalone gzip**.
- The actual forecast math (everything else) is **~21 KB gz** after the split (`forecast-*.js` 58 KB raw).
- The KB rode in the eager set because ~12 startup-path modules (App, why, coaching, pipeline, calendar, admin, management, task-queue, forms-print, metric-lineage, session...) import `InfoIcon` from forecast.js.

**What shipped:** `engine/knowledge-base.js` (article text, `InfoCard`, panel; registers itself on `globalThis.__mfKB`), `components/InfoIcon.js` (tiny eager shell, loads the KB on first click, fallback card while in flight, closes quietly on a failed load), `engine/kb-index.js` (generated key->title map so the icon, hover title and "unknown key renders nothing" are unchanged). forecast.js re-exports `InfoIcon`/`KnowledgeBasePanel`, so no importer changed, including App.js (zero App.js edits).

**Eager total 848.61 KB -> 731.70 KB (-116.9 KB).** Forecast math was left eager on purpose: App.js, session, pipeline, why, coaching and ~50 panels call `forecastDay`/`compute6wk`/`bLocIdx`/`getModelAssignment` synchronously (some inside render and inside `setDs` updaters). Making that 21 KB async would need a loaded-guard at every one of those sites for little gain, and a throwing render path is exactly the white-screen incident of the day. Deferred call sites: all of them, by decision. Nothing needs a forecast value before first paint that was newly deferred, so `homeSettledGateRef` was not touched.

**Guards:** `FORBIDDEN_EAGER = ['knowledge-base']` in `scripts/check-bundle-budget.mjs` (runs in `npm run build`, so CI). `kb-index-sync.test.js` (index == KB_ARTICLES; run `node scripts/gen-kb-index.mjs --write` after editing an article). `info-icon-lazy-kb.test.js` (cold click -> fallback -> real article; failed load). Vitest `setupFiles` (`src/test-setup/kb-preload.js`) pre-registers the KB so the ~50 older InfoIcon tests still render synchronously.

**Standing gotcha:** after adding/renaming a KB article, regenerate the index or the icon will not render for the new key.
