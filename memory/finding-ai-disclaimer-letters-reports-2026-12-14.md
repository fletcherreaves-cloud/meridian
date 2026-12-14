# AI letter/report disclaimer sweep — 2026-12-14

Owner ask, verbatim: *"For all AI generated letters and reports, let's make sure to include they
were put together using actual data, trends and results with the assistance of AI and that AI
can make mistakes. Verify for accuracy. Of course you can reword it."*

Scope: every surface where SAGE (via `callSageOnce()`/`callSageStream()`, or the one hand-rolled
`sage-chat` caller in `above-store-onepager.js`) writes free-text narrative presented to the
reader as a finished document — a letter, brief, report, executive summary — not a live
back-and-forth chat. Deliberately NOT applied to purely structured/computed output (a number from
a forecast model, a plain table) that has no AI-written prose component.

**Method:** grepped `src/` for `callSageOnce`, `callSageStream`, `AI-generated`/`AI generated`,
`(AI)` labels, and `AI-written`, then read every hit's actual call site (not just the string) to
decide whether it's a narrative-document surface, and whether a print/export/download/clipboard
path carries that content out of the live React render. The task's own starting list undercounted
by one real call site (`above-store-onepager.js`'s `askSageStream`, which calls `sage-chat`
directly rather than through `lib/sage-client.js`) — re-running the grep rather than trusting the
starting list found it.

## Surfaces changed (16 call sites across 10 files)

| # | Surface | File | On-screen | Export/print/copy |
|---|---|---|---|---|
| 1 | GM Coaching Letters | `engine/coaching.js` | Subtitle reworded | Print footer (`doPrint`) + clipboard copy (`doCopy`), both single + batch modes |
| 2 | Location Intelligence "AI Narrative" mode | `features/location-intel.js` | Disclaimer line under the AI brief | Disclaimer baked into `liGenerateExportHTML()`'s AI section (print + `.html` download) |
| 3 | Performance Brief (AI) / "🧠 Generate Intelligence Brief" | `views/analytics.js` `LocationBrief` | Disclaimer line under rendered brief | `.txt` export content + `App.js` RoutePanelShell subtitle |
| 4 | District Lens "📖 District Story" | `views/analytics.js` `DistrictLensPanel` | Disclaimer line (no export exists) | n/a |
| 5 | District Priority Brief "✍ Weekly Narrative" | `views/analytics.js` `DistrictPriorityBrief` | Disclaimer line | Clipboard-copy text (only export path) |
| 6 | AI Performance Insights tab | `views/analytics.js` `AIInsightsTab` | Footer line reworded | n/a (no export) |
| 7 | Historical Sales Anomaly Scanner export | `views/analytics.js` `AIBacktestScanner.exportHTMLReport()` | n/a (inline AI lookups are ephemeral, see "left alone" below) | Conditional disclaimer in exported HTML, only when ≥1 row is AI auto-tagged |
| 8 | Location Dossier "🧠 Generate Narrative" | `views/location-dossier.js` | Disclaimer line under narrative | None needed — confirmed `getExportData()`/`ReportShell` never includes the narrative in CSV/Excel/PDF/print |
| 9 | Pre-Forecast Brief "🤖 AI Executive Summary" | `features/projections.js` `PreForecastBrief` | Disclaimer line | None needed — modal has no print/export |
| 10 | At A Glance "AI Narrative" toggle | `views/at-a-glance.js` | Hover-tooltip "ⓘ" icon (one-line dashboard comment, not a document) | None needed — confirmed `buildAtAGlancePrintHtml()` only ever receives `ruleComment`, never `aiComment` |
| 11 | The Huddle | `views/curated-home.js` `HuddleNarrative` | Hover-tooltip "ⓘ" icon (one-sentence home-tile note) | n/a (no export) |
| 12 | Store Dashboard AI insight widgets (Peaks/Priority tabs) | `views/store-dash.js` `AITabInsight` | Footer disclaimer inside insight box | Printed Action Plan (`printPlan()`) — disclaimer under the "AI COACHING ANALYSIS" section specifically |
| 13 | Above-Store One-Pager "🧠 Analysis" | `views/above-store-onepager.js` | Disclaimer line under the AI read | Printed one-pager's own `aiHtml` section gets the matching line |
| 14 | Anomaly Review pack (downloadable HTML a GM fills out) | `features/calendar.js` `generateReviewPack()` | n/a (it's a download, not an in-app render) | Conditional disclaimer banner, only when ≥1 row has an AI "💡" suggestion |

Exact wording used (reworded per surface rather than one canned sentence, per the owner's "of
course you can reword it"):

- Full-length (letters/briefs/reports): *"Assembled from \[this store's/this scope's/this
  district's\] real \[trend data and findings/metrics/rollup\] \[above\], with AI writing the
  \[letter/narrative/summary/analysis\] — AI can make mistakes, so verify it for accuracy before
  acting on \[it/sharing it\]."* — varied per surface's own noun (letter, brief, summary, analysis,
  read, narrative) and what's "above" it (the data being referenced).
- Short inline (At A Glance / Huddle): *"Written by AI from \[today's/this district's\] real
  \[flags and trends/data\] — AI can make mistakes, so verify before acting."* — in a hover
  tooltip, not inline text, since these are one-line dashboard/home-tile comments, not documents.
- Clipboard copy (coaching letters, Weekly Narrative): the disclaimer sentence is appended to the
  copied plain text itself, since that's the one thing that travels when the content is pasted
  into an email or shared externally.

## Deliberately left unchanged, with reasoning

- **`views/sage.js`'s chat panel disclaimer** (`'⚠ AI-generated — advisory, not a guarantee.
  Verify before acting.'`) — left exactly as-is. SAGE chat is a live back-and-forth conversation,
  not a saved document; the owner's ask was specifically about "letters and reports" — finished
  documents someone reads or acts on later, not a chat reply. Updating it to the fuller wording
  was considered and rejected: it would make the header busier for a conversational surface where
  the existing short line already does the job, and the task description itself flagged this as a
  judgment call ("your call, document why either way").
- **`engine/why.js`'s `lookupMissEvent` ("🔍 AI Lookup")** and **`engine/swing-context.js`'s
  `aiScourForSwing` ("AI scour")** — reactive, on-demand web-search lookups returning a 2-3
  sentence answer inline in `store-dash.js`/`SwingAlarm.js`. Confirmed no print/export/download
  path exists for either (`grep` for printHtml/download in both consuming files: none). Both are
  already self-hedging by design ("candidates, never a confirmed cause" / "worth checking, never a
  confirmed cause") — closer to one chat answer than a finished letter/report, so out of scope.
- **`features/calendar.js`'s `searchUpcomingEvents()`** — returns structured JSON candidates that
  require explicit human approval in the Pending review queue before becoming a calendar event;
  never rendered as free-text prose to the reader. Structured, not narrative — out of scope per
  the task's own "don't touch purely structured/computed output" instruction.
- **`views/analytics.js`'s `AIBacktestScanner`'s inline per-row AI lookups** (`lookupAnomaly`,
  `lookupAnomalyForBatch`) — same reasoning as why.js/swing-context.js: short inline web-search
  answers, no export of their own. The ONE place their output does get baked into a shareable
  export (`exportHTMLReport()`'s "AI Matched" tag cells) got the disclaimer at that export
  boundary instead (see #7 above) — covering the real risk (an exported report implying a
  confirmed cause) without adding a disclaimer to every single ephemeral inline answer.
- **GM Monthly Recap** (`engine/gm-monthly-recap.js`, `views/gm-monthly-recap.js`) — checked for
  `callSageOnce`/`callSageStream`/`AI-generated`: none. Purely computed numbers, no AI-written
  narrative component at all.
- **Email Digests** (`engine/email-digest-catalog.js` + the 3 live send scripts —
  `scripts/eom-digest-send.mjs`, `scripts/weekly-cycle-digest-send.mjs`,
  `scripts/weekly-platform-digest-send.mjs`) — checked each for any Claude/Anthropic/AI call:
  none. All three are structured data rollups (count completion, stream health, bundle size),
  nothing AI-written reaches the actual emailed content today.
- **Panel labels carrying "(AI)"** (`panel-registry.js`'s `brief`/`loc-intel`/`signals` entries,
  `tutorial.js`'s copy) — these are panel titles/doc text, not generation call sites; no change
  needed beyond what's already covered by the panels they name.

## Verification

- `npm run build` — clean, payload budget unaffected (807.18 KB / 850 KB gzipped eager total,
  measured after merging this branch onto the current `main` tip — no new static imports, every
  edit touched an existing lazy-loaded panel's own file).
- `npx vitest run` — full suite green (see PR for the run this was checked against).
- No existing test asserted the exact strings this change reworded (`AI-drafted, data-grounded
  coaching...`, `AI-powered analysis · Sales trends...`) — checked by grep before editing, so no
  test updates were needed alongside the wording changes. The one existing test that DOES assert
  an exact disclaimer string (`dispatch-sage-advisory-disclaimer-2026-11-11.test.js`, SAGE chat's
  header line) was left passing unchanged, since that surface wasn't touched.
