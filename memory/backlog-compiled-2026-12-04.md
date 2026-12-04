# Compiled backlog — forgotten/half-built owner asks (2026-12-04)

Marlowe (Night Audit). Companion data file: `memory/backlog-compiled-2026-12-04.json` (19 items,
one object per card, schema: title/body/source/confidence/status_hint).

## Why this exists

The owner is, in his own words, "a very overactive thinker" — real asks sometimes get mentioned
once, half-built, or dropped without anyone deciding against them, because attention moved on.
The 2026-12-04 strategic review (`memory/strategic-review-2026-12-04.md`) already caught one case
of this (Smart Targets custom lookback periods) and named four more stale vision-doc items,
already posted as Decision cards on The Pass. **This pass deliberately does not re-list those** —
it goes looking for the same pattern everywhere else: `memory/`'s ~650 files, panel-registry.js,
and git log, rather than the owner's own July roadmap.

## Method

1. Read `memory/MEMORY.md`'s index and the strategic review first, to know what's already being
   tracked, so this pass adds to it rather than duplicating it.
2. Found `memory/project-backlog.md` (970 lines) was the single richest source — it has its own
   convention of explicit "Idea logged for later" / "Queued" headers for exactly this kind of
   item, several already correctly marked `✅ RESOLVED` when they shipped. Read it in full.
3. Read every `memory/notes-NN-queue.md` field-note file (raw owner asks, captured verbatim,
   explicitly "not scoped yet") and the `memory/plan-*.md` design/scoping docs from
   2026-11-01 onward — these are where a real ask gets a real design pass and then, often, no
   follow-up build.
4. For every candidate, **checked the current state before trusting the memory file**: grepped
   `src/` for the relevant code/flag, checked `git log --all --oneline` for a shipping commit,
   and in a few cases read the actual current file (e.g. `panel-registry.js`'s live `kind:`
   fields, `PanelControls.js`'s `_selectStyle` export status) rather than trusting the doc's own
   "not built" note at face value. This is what CLAUDE.md's "measure it, don't reason about it"
   rule asks for, and it's also exactly how several of the strongest findings below were
   confirmed (e.g. 3 of 5 recommended panel promotions shipped, 2 did not).

## A few of the more interesting finds

- **"The Bridge" — the owner's own home-screen concept — was never built.** Of the four
  role-based home-screen mockups from the "Four Decks" exploration, the three for other roles
  (supervisor, GM, SM/AM/DM) all shipped for real. The one for the owner's own altitude
  (district/VP/Owner/Admin) never got past the mockup stage. There is zero code referencing it.
- **Two panels a report explicitly said were "proven, not experimental" never got promoted,
  while three siblings from the exact same report did, the same week.** `panel-registry.js`
  still has `opportunity-dollars` and `forms-completion` as `kind:'test-kitchen'` — invisible to
  anyone with Test Kitchen (beta mode) off — while `proj`, `pvsa`, and `dialedin` from the same
  2026-11-07 review were promoted days later. This is a one-line fix sitting undone for no
  decided reason.
- **The Insight Ledger** — a real, explicit owner directive ("I remember this and want to not
  lose it") to give Meridian's AI findings a persistent memory — got as far as a single
  fire-volume measurement meant to decide if the idea even works, and then nobody ever took the
  second reading the plan itself said was the actual gate. ~4 months idle.
- **SAGE's newest tool may not actually be live.** The `check_delivery_tax_rates` tool and its
  table shipped in code yesterday (2026-12-03), but the live edge function was deliberately not
  redeployed pending a review that may or may not have happened since — flagged here specifically
  because it's cheap to check and easy to otherwise assume is live just because the code exists.

## Filtered out: ~28 candidates checked and found already resolved, not genuine gaps, or not real asks

Not padded into the list above. Found and ruled out, with the evidence that ruled each one out
(mostly a shipping commit or a live code check):

- Alerts/Notifications customization + expiry — ✅ RESOLVED 2026-10-12.
- Recount visibility report (EOM Recount-Impact Report) — ✅ RESOLVED 2026-10-03/10-16.
- Inventory Excess Cases eaches-vs-cases bug — ✅ RESOLVED 2026-10-03.
- LifeLenz Data Explorer builds — Schedule Discipline, Compliance Audit, Employee Performance —
  all three shipped and live-validated.
- 4 small brain-dump items (district content off per-store StoreDash, Home nav route-clear,
  default landing panel, AAG heatmap/bullseye placement) — all confirmed ✅ DONE 2026-11-24.
- Monthly Targets in-app editor (task #62) and Yearly Targets field customization Tier 1 —
  shipped (Tier 2, genuinely new custom metrics, is still open — kept in the list above).
- Sidebar nav condensed into expand/collapse sections (task #98) — shipped.
- "Celebrate the wins" (Notes 73 #4, all 3 sub-items) — shipped v5.752–753.
- Per-panel info-icon help rollout (Notes 73 #1) — 97/119 KB keys wired; the 22 remaining are
  each individually confirmed structurally unwireable (chart legends, raw-HTML print tables),
  not an oversight.
- Tolerance-band wiring + district rollup + Coaching feed (dispatch #94, all 3 phases) — shipped.
- Numerator/denominator ratio-metric averaging fix (dispatch #82's queued item) — shipped as
  `metricSumRatio`.
- GM Daily Review's Tickets/Calendar section (Notes 75, task #155) — shipped; the one real gap
  (Maintenance Tickets) is a genuinely blocked data source (QSRSoft's own WAF), not a miss.
- YoY Trend dashboard (task #90) — shipped.
- Recommendation Accuracy Ledger Phase 1 — shipped.
- Projection ownership/delegation settings — shipped (two small deliberately-deferred sub-items
  judged too minor to list separately).
- The Huddle Phase 1 (win narrative) and Phase 2's Memory + The Save — shipped.
- Forecasting Command Center Phase 1 (the actual forecast-model port) — shipped and confirmed
  complete; Phase 2 is the one kept in the list above.
- Shift Scoreboard, The Patch, Game Plan (3 of the 4 "Four Decks" screens) — all shipped.
- "View As" role scope — shipped.
- SAGE-managed-agents pilot — a deliberate, reasoned "not yet, re-check pricing and volume
  later" decision, not a forgotten ask.

## What I did not do

Did not re-list the 4 stale items + 1 nuanced gap the 2026-12-04 strategic review already found
and already turned into Decision cards on The Pass (DT/speed weekly-trend chart, panel
effectiveness scorecard, Smart Targets v1 retirement, Profit-Leak/Operational-Coherence indices,
the Graded-Visit Predictor nuance) — including them here would be padding a list the owner is
already looking at, not finding something new.
