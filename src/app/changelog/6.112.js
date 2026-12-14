// @ts-nocheck
export default {version:'6.112', date:'2026-12-14', changes:[
  '**AI-generated letters/reports now disclose they were assembled from real data with AI ' +
  'writing the narrative, and that AI can make mistakes — owner ask, verbatim: "let\'s make ' +
  'sure to include they were put together using actual data, trends and results with the ' +
  'assistance of AI and that AI can make mistakes. Verify for accuracy."** Grepped broadly ' +
  '(`callSageOnce`/`callSageStream`, `AI-generated`/`(AI)` labels) rather than trusting the ' +
  'known-surfaces list alone — one real call site (`above-store-onepager.js`\'s own hand-rolled ' +
  '`askSageStream`, not routed through `sage-client.js`) wasn\'t in that list. Every surface ' +
  'that generates free-text AI narrative presented as a finished letter/report/brief got the ' +
  'disclaimer BOTH on screen and in whatever print/export/download/clipboard copy carries that ' +
  'same content out of the app — a disclaimer that only shows in the live React render and ' +
  'vanishes from the PDF/HTML export was treated as not done:',
  '**GM Coaching Letters** (`engine/coaching.js`) — on-screen subtitle reworded; the printed ' +
  'letter (single + batch, same `doPrint()`) gets a footer disclaimer line; the clipboard-copy ' +
  'text (`doCopy()`) gets the same line appended, since a coaching letter is routinely pasted ' +
  'into an email to a GM.',
  '**Location Intelligence / Market Intelligence (AI)** (`features/location-intel.js`) — the ' +
  'on-screen "AI-Generated Intelligence Brief" section and the downloadable/printable export ' +
  'HTML (`liGenerateExportHTML()`, only when the AI section is actually included) both get the ' +
  'disclaimer line.',
  '**Performance Brief (AI) / "🧠 Generate Intelligence Brief"** (`views/analytics.js`\'s ' +
  '`LocationBrief`) — on-screen disclaimer under the rendered brief; the `.txt` export download ' +
  'and the `RoutePanelShell` subtitle (`App.js`) both updated to match.',
  '**District Lens "📖 District Story"** and **District Priority Brief "✍ Weekly Narrative"** ' +
  '(`views/analytics.js`) — on-screen disclaimer text; the Weekly Narrative\'s clipboard-copy ' +
  'button now appends the disclaimer to the copied text (no print/export existed for either, ' +
  'so clipboard was the one real "leaves the app" path to cover).',
  '**AI Performance Insights tab** (`views/analytics.js`\'s `AIInsightsTab`, store dashboard) — ' +
  'footer line reworded to name the real data + AI-mistakes/verify.',
  '**Historical Sales Anomaly Scanner export** (`views/analytics.js`\'s `AIBacktestScanner`, ' +
  '`exportHTMLReport()`) — a conditional disclaimer line (only when any row is AI auto-tagged) ' +
  'since most of that report is plain statistical variance, not AI narrative; only the ' +
  '"AI Matched" tag cells are AI-written.',
  '**Location Dossier "🧠 Generate Narrative"** (`views/location-dossier.js`) — on-screen ' +
  'disclaimer under the narrative; confirmed its export/print/CSV/Excel path (`ReportShell`\'s ' +
  '`getExportData`) never includes the narrative at all, so no export change was needed there.',
  '**Pre-Forecast Brief "🤖 AI Executive Summary"** (`features/projections.js`) — on-screen ' +
  'disclaimer; this is a gate modal with no print/export, so on-screen was the whole scope.',
  '**At A Glance "AI Narrative" toggle** (`views/at-a-glance.js`) — a small hover-tooltip "ⓘ" ' +
  'next to the one-line AI district comment (confirmed `buildAtAGlancePrintHtml()` only ever ' +
  'receives the rule-based comment, never the AI one, so the printed report needed no change).',
  '**The Huddle** (`views/curated-home.js`\'s `HuddleNarrative`) — a small hover-tooltip "ⓘ" ' +
  'next to the one-sentence home-screen note, matching `forecast.js`\'s own InfoIcon-style ' +
  'affordance rather than a full sentence on a home-screen tile.',
  '**Store Dashboard AI insight widgets** (`views/store-dash.js`\'s `AITabInsight`, reused by ' +
  'Peaks/Priority tabs) — footer disclaimer inside the insight box; the printed Action Plan ' +
  '(`printPlan()`) gets a disclaimer line under its "AI COACHING ANALYSIS" section specifically ' +
  '(the rest of that printed plan is structured/computed, not AI-written).',
  '**Above-Store One-Pager "🧠 Analysis"** (`views/above-store-onepager.js`) — on-screen ' +
  'disclaimer under the AI read; the printed one-pager\'s own AI section gets the matching line.',
  '**Anomaly Review pack** (`features/calendar.js`\'s `generateReviewPack()`, the standalone ' +
  'downloadable HTML a GM fills out and submits) — a conditional disclaimer banner (only when ' +
  'at least one row has an AI-written "💡" suggestion) since most of this pack is the GM\'s own ' +
  'form.',
  '**Deliberately left unchanged, with reasoning:** SAGE\'s own chat panel keeps its existing ' +
  '"AI-generated — advisory, not a guarantee" line as-is — a live back-and-forth chat is not a ' +
  'saved letter/report, and the owner\'s ask was explicitly about documents put together for ' +
  'someone to read/act on later. The reactive "🔍 AI Lookup"/"🤖 AI Batch" event-cause lookups ' +
  '(`engine/why.js`, `engine/swing-context.js`, `views/analytics.js`\'s batch anomaly scan) and ' +
  'the proactive calendar event search (`features/calendar.js`\'s `searchUpcomingEvents()`) stay ' +
  'untouched too — these are short, ephemeral, already-hedged ("candidates, never a confirmed ' +
  'cause") inline lookups with no print/export path, closer to a single chat answer than a ' +
  'finished document; the one place one of them DOES get baked into a shareable export ' +
  '(the Anomaly Scanner\'s HTML report and the Anomaly Review pack) got the disclaimer at that ' +
  'export boundary instead. GM Monthly Recap and the three live Email Digest scripts ' +
  '(EOM/Weekly Cycle/Weekly Platform) were checked and carry no AI-written narrative at all — ' +
  'purely structured/computed content, nothing to disclose.',
  'Full list of every surface touched, the exact wording used at each, and the reasoning behind ' +
  'every judgment call above: `memory/finding-ai-disclaimer-letters-reports-2026-12-14.md`.',
]}
