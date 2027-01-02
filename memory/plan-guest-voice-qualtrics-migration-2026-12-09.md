# Guest Voice: SMG → Qualtrics migration plan (2026-12-09)

## The ask (owner, verbatim)

"12/30/26 (as early as 12/28/26) we migrate to Qualtrics for all customer survey and feedback
reporting (surveys, replacing SMG, 800 contacts and Google reviews, which are new and expected as
we discussed a while back) so let's come up with a name that fits for that arsenal please and
update references throughout. You and I will dig into specifics as the new platform comes online,
I already have access, but no data yet. The metrics, OSAT, B2B, EAD etc at unchanged from what I
know at the moment."

Reading this precisely:
- **Timing**: officially 2026-12-30, possibly as early as 2026-12-28.
- **What's replaced**: SMG (both the FullScale aggregate scorecard and the customer comment PDFs)
  moves to Qualtrics.
- **What's newly added under the same umbrella**: 800 contacts (the phone complaint/comment line)
  and Google reviews — both explicitly new data sources folding into this same feature area, not
  separate panels.
- **Metrics stay put**: OSAT, Accuracy B2B, and the other existing metric definitions are
  unchanged "from what I know at the moment" — this is a source/platform swap, not a metric
  redefinition. (The owner wrote "EAD" — the closest real existing metric in this codebase is EAP,
  "Experienced A Problem"; flagging the discrepancy here rather than guessing, in case EAD is a new
  Qualtrics-specific metric to clarify once real data arrives.)
- **No data yet**: owner has Qualtrics platform access already, but zero real data to design the
  actual integration against. The real technical migration (new pull/parser, schema, field mapping)
  is explicitly deferred: "we will dig into specifics as the new platform comes online."

## What this session actually did (2026-12-09) — Phase 1, name + user-facing branding only

**The name: "Guest Voice."** Not invented from scratch — it was already half-adopted:
`src/app/panel-registry.js`'s nav entry has carried `label:'Guest Voice'` since the file's original
commit (`5b563023`), while the panel's own rendered title, CLAUDE.md, and most in-code references
still said "SMG VOICE." That was a live, pre-existing naming inconsistency (nav said one thing, the
panel's own header said another) — this pass makes the two agree, and formalizes "Guest Voice" as
the umbrella name going forward, explicitly covering Qualtrics surveys + 800 contacts + Google
reviews once that data arrives, not just the SMG slice.

**Changed (user-facing display text only):**
- `src/views/smg-voice.js` — both `RoutePanelShell` `title:` strings (empty-state and main panel)
  changed from `'SMG VOICE'` to `'Guest Voice'`, matching the nav label. Header comment updated to
  explain the rename and point here.
- `src/views/report-subscriptions.js` — the "My Reports" subscription tile's `label` changed from
  `'SMG VOICE'` to `'Guest Voice'`. **The `key: 'smg-voice'` is UNCHANGED** — it's the persisted id
  for every saved "My Reports" subscription; renaming it would silently orphan existing saved
  reports.
- `CLAUDE.md` — top overview line, the Panels & Modules table row, and the External Data Sources
  table row all renamed to "Guest Voice" with this migration flagged inline.
- Two tests updated for the label change: `src/__tests__/reports-hub.test.js` (tile-finder text),
  `src/__tests__/dispatch-smg-voice-report-subscription-2026-09-18.test.js` (label assertion,
  tightened from a loose `/SMG/i` regex match to an exact `'Guest Voice'` check since the label is
  now fixed and known).

**Deliberately NOT changed in this pass** — and why:
- **Everything describing how data actually gets into the app today** (e.g. "Drop a
  FullScale_Report.xlsx... or an SMG VOICE PDF for customer comments" in `smg-voice.js`'s empty
  state; SAGE's natural-language tool descriptions in `src/views/sage.js`; the Help Guide detail
  text in `src/engine/forecast.js`; Data Manager coverage labels in `src/views/analytics.js`;
  `performance-reviews.js`'s auto-fill source citations). This prose is **still literally true** —
  the data really does come from SMG today — and rewriting it now would make it inaccurate until
  the actual cutover happens. Renaming this is Phase 2, timed to the real migration.
- **Internal data-layer identifiers**: `ds.smgRows`, `ds.smgFullscale`, the `smg_fullscale` /
  `smg_voice_performance` Supabase table names, the parser `type:` strings (`'smg-voice'`,
  `'smg-fullscale'`) in `src/parsers/index.js`, `src/engine/metric-provenance.js`'s `system: 'SMG
  VOICE'` / `table: 'smg_fullscale'` taxonomy values (used as real cross-referenced data, not just
  display text — e.g. `src/views/metric-lineage.js`'s color-map keys off these exact strings), and
  SAGE's `query_smg` tool name (would need an edge-function redeploy to take effect). These are
  tightly coupled to the real data layer and will very likely need a genuine redesign once the real
  Qualtrics/800-contacts/Google-reviews field mapping is known — renaming them blind now, before
  that design exists, risks doing the work twice.
- **Historical `src/app/changelog/*.js` entries** — never retroactively rewritten, standing rule.
- **`src/views/task-queue.js`'s seed items** (e.g. `seed-smg-cal`) — historical roadmap records,
  not live UI text.

## Phase 2 — the real migration (owner: "we'll dig into specifics as the new platform comes online")

Not started. Do this once real Qualtrics access produces actual data to design against — expected
window 2026-12-28 through 2026-12-30:

1. **Confirm the exact metric set** against real Qualtrics output — verify OSAT/Accuracy B2B/EAP
   (or EAD, if that's a real distinct Qualtrics metric — clarify with the owner) map cleanly, flag
   anything that doesn't.
2. **Design the new data model**: does Qualtrics expose an API (per this repo's standing "API over
   email" rule — pull the API, don't wait on manual uploads or emailed exports, per CLAUDE.md's Dev
   Rules)? What about 800 contacts and Google reviews — do those have their own APIs, or do they
   need their own manual-upload fallback like SMG does today? New or renamed Supabase tables as
   needed (following CLAUDE.md's standing live-session DDL authorization), with RLS/`tenant_id`
   like every other stream.
3. **Build the new pull/parser** — likely a new `scripts/qualtrics-*.mjs` following the existing
   two-path-auth pattern other automated pulls use, or new parser(s) in `src/parsers/index.js` if
   manual upload stays the fallback path.
4. **Only then** do the deeper internal rename: `ds.smgRows`/`ds.smgFullscale` → whatever the new
   shape needs, `metric-provenance.js`'s `system`/`table` taxonomy, `metric-lineage.js`'s color map,
   SAGE's `query_smg` tool (rename + redeploy `sage-chat`), parser `type:` strings, Data Manager
   labels, and every remaining prose reference this Phase 1 pass deliberately left alone. Grep for
   `SMG` across `src/` again at that point — this file's own survey (2026-12-09) found ~150 matches
   across ~30 files; expect most of them to need a look, not necessarily a change (some may stay as
   historical "migrated from SMG" context).
5. **Fold in 800 contacts and Google reviews** as genuinely new data under the Guest Voice umbrella
   — not bolted onto the existing SMG-shaped tables, since neither is SMG-sourced data today.

## Status

Phase 1 (name + user-facing branding) shipped this session. Phase 2 (real data migration) is
explicitly future work, gated on the owner having real Qualtrics data to design against.

## OSAT bonus target: the higher of 82% and the business unit average (owner, 2026-12-16)

Owner, verbatim: "the 82% for added context with the * is a dual part target. The standing target is
at or above 82% is good for bonus, the caveat is has to better than the business unit average, which
could be higher, in which case the higher number would be the determining factor." Source of the BU
average: "I should be able to get it from the new Qualtrics once it goes live in a week or so."
Period: "Monthly, i presume. I can always update later."

Design (agreed direction, not built yet; card on The Pass):
- The yearly target stays the literal 82% from the 2027 file ("82%*" parses as 0.82; the owner asked
  for the percent only, no flag). The rule lives on the OSAT metric, not on the cell: effective
  target = max(0.82, business unit OSAT average for the same month).
- New table `target_benchmarks` (tenant_id, metric, scope 'business_unit', year, month, value,
  source 'qualtrics'|'manual', updated_by/at), written under the same designated-editor RLS as
  monthly_targets (`can_edit_official_targets()`). Never stored in yearly_targets or
  monthly_targets, so it cannot overwrite or leak into another metric.
- Grading: when the month's BU value is missing, grade against 82% and say so on the tile ("BU
  average not in yet -- the bar may rise"). When present, the tile shows which number governs:
  "Target 84.1% (BU average, above 82%)".
- Period: monthly, held as a single setting so it can change later without touching data.
- Source: capture the BU average from the first real Qualtrics export (do not guess the field until
  real data exists -- same rule as the rest of this migration); a manual monthly entry for the
  designated editor is the fallback until then.

## 2027-01-01: Qualtrics is live, first look at a real export

Source: one dashboard CSV the owner exported by hand, plus screenshots of the scheduled-email form. No scores are recorded here (public repo).

**How data can leave Qualtrics:** the "Tell the Arches" dashboard can email an export on a schedule: any mix of pages, any days of the week, a set time, a CSV attached
(`QualtricsDashboardExport.csv`), with the filters that are on at the time baked in. 13 pages: Restaurant-Level (Overview, Order Accuracy, Food and Drink Quality, Hospitality,
View Comments, Crew Recognition) and Franchise-Level (Franchisee Overview, Driver Drill Down, Order Accuracy, Food and Drink Quality, Hospitality, View and Analyze Feedback,
Crew Recognition). That fits the watched-email pipeline we already run. Whether the account has API access is not known yet.

**What the Restaurant Overview page holds:** blocks of `Title:` / `Description:` / a small table, one after another in one CSV, CRLF. Overall satisfaction top box and bottom-2
box, likelihood to return, Google rating with a monthly trend, satisfaction by channel, weekday and day part, drivers of satisfaction and dissatisfaction.

**What that page does not hold:** any store number, any single response, any comment. It is every store the login can see, added together.

### The scheduled email, all 13 pages (test received 2027-01-01)

From `customerfeedback@surveys.mcdonalds.com`, subject "Qualtrics Reports", one attachment `QualtricsDashboardExport.csv` (about 105 KB, 13 pages, each block now carrying a
"Filter Selection" line that states its own date window). **This one can feed a per-store Guest Voice.**

| Page | Per-store table | Window it came with |
|---|---|---|
| Franchisee Overview | Breakout by Restaurant: responses, OSAT top box, OSAT bottom-2, likelihood to return, value for money, Google ratings count and average | This Week |
| Driver Drill Down | satisfaction and dissatisfaction drivers by restaurant | This Month |
| Order Accuracy | accuracy issue share and type by restaurant | since Oct 12 |
| Food and Drink Quality, Hospitality | issue share and type by restaurant | This Month |
| View and Analyze Feedback | comment count and sentiment by restaurant (sentiment was all 0% in the test) | This Month |
| Crew Recognition | recognition count by restaurant | This Month |

Comments come through with the score, restaurant name (no number), channel and a timestamp: survey comments and crew recognition for This Month. The Google comment blocks were empty.

- Store labels are `03708-ARDMORE-BROADWAY` or plain `03708`, so the number is the first five digits. Comment rows give the name only: build the name-to-number map from the
  per-store table in the same file, never from a typed list.
- A store with no responses in the window is left out of the table entirely. Missing is not zero.
- A percentage here does not always divide evenly into "# Responses" (some guests skip a question), and there is no x/y count beside it. Store figures cannot be added into a
  group figure exactly; take the group figure from its own block.
- The windows roll (This Week, This Month), so each email replaces the last one for the same week or month. Keep the window with every saved row.
- There is no SMG-style "Accuracy B2B" in any block. The nearest thing is the accuracy issue share, which is asked differently. Do not join the two as one trend line.

**Traps to handle when a parser is written**
- "Very Satisfied" (top box) is SMG's 5-star share (`osat_5`), NOT the satisfied-or-better share (`osat_top2`) that the 90% goal is set against. Satisfied-or-better can be
  rebuilt here only from the driver tables' response counts.
- In "Overall Satisfaction and Likelihood to Return - Trend" the LTR column does not agree with the separate LTR trend block. Use the separate block.
- Trend rows name the year only on the first row and again in January ("Dec", then "Jan 2027").
- The same channel is "McDrive" in one block and "Drive Thru" in another. Percent changes start with an apostrophe (`'+71%`).
- "Over previous month" is against almost no responses until a full month has gone by, so it means nothing at first.
- Comments and crew recognition can carry names and contact details: private table, never the repo or job logs.

### First scheduled email (received 2027-01-02 09:03 UTC, 3:03 AM Central)

- Arrived on its own, same sender and subject as the test, same 118 blocks in the same order, so a parser can key on page plus title. Two blocks share a title on different
  pages, so the title alone is not enough.
- Comment sentiment and the Google comment block, both empty in the test, carry data now.
- A store can be absent from one table and present in another in the same file (26 stores in Breakout by Restaurant, 22 in the driver tables, 17 in Comments by Restaurant).
- **The windows leave a gap.** Every block is "This Week", "This Month" or the accuracy page's own start date, and the email leaves at 3 AM. Responses that come in after the
  last email of a week or a month are never in any email, because the next one has already rolled over. Keep the daily email, and add one that is set to the week and month just
  closed if Qualtrics offers it. Which day its week starts on is not known yet.
- It lands in the owner's inbox only. Nothing in Meridian reads it yet.

### Weekly and monthly schedules (test copies received 2027-01-02 17:15 to 17:17 UTC)

- Subjects "Weekly Qualtrics" and "Monthly Qualtrics". Each schedule sends two emails: `Export.pdf` (25 pages) and `Export.csv`.
- The two CSVs were byte for byte the same file. Both PDFs read "This Week" and "This Month", so neither one is set to the period that just closed.
- These CSVs carry **no "Filter Selection" line**, unlike the daily one, so the file alone does not say what dates it covers. A reader must refuse or label such a file.
- On the daily file, the Restaurant-Level pages and both Order Accuracy pages read "All Time"; only the Franchisee Overview is "This Week"; the rest are "This Month".
- All 27 stores were in the main table by then. A store appears once it has a response.
- **After the owner changed the settings (tests at 17:26 to 17:28 UTC):** the monthly and the original "Qualtrics Reports" test emails now carry the "Filter Selection" line on every page, and their two files matched on all but one of 2,027 lines (one percentage moved between the two sends, 50 seconds apart). Same layout, so one reader can handle both.
- The plan: the original schedule runs every night at about 22:30 Central, which catches the last night of each week and month before the window starts over. Check the first few nights to learn when Qualtrics starts its day and its week.

