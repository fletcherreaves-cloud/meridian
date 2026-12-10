---
name: plan-huddle-pre-warn-relay-2026-12-10
description: The Huddle Phase 2 — Pre-Warn (pattern-detection half) and Cross-Role Relay, built. Owner's answers on the decision card dec-huddle-phase2-2026-12-05, Pre-Warn's confidence threshold and its justification, and why Cross-Role Relay reuses The Save's ledger.
metadata:
  type: project
---

# The Huddle Phase 2 — Pre-Warn + Cross-Role Relay (task #125/#128)

Builds the two concepts `memory/plan-huddle-phase2-2026-11-08.md` scoped but never built: Pre-Warn
(§3) and Cross-Role Relay (§4). Memory and The Save (§1/§2) already shipped (v5.701/5.700) and are
untouched here, except that Pre-Warn/Relay reuse their exact mechanisms rather than parallel ones.

## The owner's answers (decision card dec-huddle-phase2-2026-12-05)

- Relay-item expiry: **persists until invalid, not consumed on first view.**
- Can the AS mark a relay item "handled"? **Yes.**
- Q1 — build Pre-Warn's pattern-detection half now, inside Memory-powered notes, even without
  push delivery? **Yes.**
- Q2 — a stated confidence threshold, or should this session propose one? **Propose one**,
  grounded in Signals Scanner's own effect-size/FDR guardrails, not a guessed round number. See
  "Pre-Warn's confidence threshold" below.
- Q3 — Cross-Role Relay: share The Save's ledger, or build a separate mechanism? **"Unsure, I
  will trust you to scope and decide."** Verified against the real code (below) and reused The
  Save's ledger — it genuinely fits.
- Q4 — anything else? **No, all good.**

## What's built

- **Pre-Warn pattern detection** (`src/engine/huddle-pre-warn.js`): a per-scope rolling flag
  history, accumulated day by day from real Huddle generate() clicks (`user_settings`, key
  `huddle_flag_history_<scopeKey>`, trimmed to 90 days), and a same-weekday recurring-pattern
  detector run against it on every generate(). Feeds `buildHuddleFacts()`'s new optional
  `preWarnFacts` — the model states the risk plainly, never re-derives it.
- **Cross-Role Relay** (`relayCandidatesFor`/`slugHeadline` in `src/engine/huddle-narrative.js`,
  wired in `src/views/curated-home.js`): the generating altitude's own top flagged stores +
  count-cycle "save" wins become relay rows in the existing `recommendation_ledger`
  (`source:'huddle_relay'`), loc-scoped so the next altitude down's own `stores` prop naturally
  picks them up — no new org/supervisor-assignment lookup. A small "✓ Mark handled" UI closes
  the loop via `updateRecommendationOutcome(dedupeKey, {status:'accepted'})`, the same status
  transition The Save's own accept/override flow already uses.
- No new tables, no DDL. `recommendation_ledger` and `user_settings` both already exist and are
  already tenant-scoped/RLS'd.

## Pre-Warn's confidence threshold — the actual proposal

Pre-Warn asks: "has store X been flagged for Y on enough of the last several Fridays, more than
its own normal rate, that it's worth a forward warning for *today*?" That's structurally the same
shape of problem Signals' Scanner already solves for metric-pair correlations — many candidate
patterns tested at once, so it needs both (a) a floor on how big the effect has to be before it's
worth surfacing, and (b) a correction for running many tests at once so a few look "significant"
purely by chance. Scanner's own two numbers
(`src/engine/correlation-stats.js`/`SCANNER_DEFAULT_MIN_ABS_R = 0.35`,
`SCANNER_DEFAULT_ALPHA = 0.05`) and its own `benjaminiHochberg()` function are reused **directly**,
not re-derived, for exactly that reason — the owner's "propose one" was an instruction to ground
it in Scanner's existing guardrails, not invent a sibling number from nothing.

Concretely, `preWarnCandidates()` (`src/engine/huddle-pre-warn.js`):

1. For every `(loc, headline)` pair this scope has ever logged, computes the pair's flagged rate
   on TODAY's weekday (`rate`) vs. its own flagged rate across every recorded day of any weekday
   (`baseline`).
2. **Effect-size floor**: `effect = rate - baseline` must be `>= 0.35` — the exact same number
   Scanner uses as its minimum `|r|`, repurposed here as a minimum rate LIFT rather than a
   minimum correlation coefficient. A pair that's flagged just as often on Tuesdays as Fridays is
   not a Friday pattern, no matter how "significant" it tests.
3. **Statistical significance**: an exact one-sided binomial tail test, `P(X >= k | n, p0)` where
   `n`/`k` are this weekday's sample size/hit count and `p0` is the baseline rate — then
   **Benjamini-Hochberg FDR across every pair actually tested this scan** (`alpha = 0.05`, same
   as Scanner), not just the ones that end up shown. This is Scanner's own "correct against the
   real search space" convention, applied to a different statistic (a binomial tail instead of a
   Pearson-r p-value).
4. A candidate fires **only when both (2) and (3) hold** — the same `effectOk && fdrSig` AND,
   never OR, Scanner's own "✓ confirmed" badge requires (`signals.js`, `c.effectOk && c.fdrSig`).
   Deliberately the more conservative reading: the Phase 2 doc's own open design question named
   noise as the exact failure mode to avoid ("a Pre-Warn that fires on a 2-in-a-row pattern will
   be noisy").
5. **Minimum sample**: `n >= 4` same-weekday recorded occurrences. This is Pre-Warn's own number,
   not Scanner's, and it's deliberately only one below Scanner's own `n >= 5` floor for a Pearson
   r (`pearson()`'s own guard) — not loosened further. The reasoning: a same-weekday sample here
   accrues roughly 7x slower than a daily metric pair (one data point per week, and only on a day
   someone actually clicked "Huddle"), so demanding Scanner's own 5 would push a real, severe
   pattern out past a month before Pre-Warn could ever fire for it at all. At `n=4`, an exact
   binomial test still has real power **for a realistic exception-type flag** — one that fires on
   a minority of days by its nature (every flag in `MORNING_RULES` is this shape: drawer opens,
   staffing gaps, etc. are exceptions, not routine). Worked example: baseline 15%, a clean 4-of-4
   streak gives `p = 0.15^4 ≈ 0.0005`, comfortably under 0.05. **Stated limitation, not hidden**:
   at a baseline near 50%, `n=4` has no power at all (`0.5^4 = 0.0625 > 0.05`) — a flag that's
   already flagged on half of all days can't produce a Pre-Warn candidate until more samples
   accrue, which is the correct, conservative behavior for a condition that isn't actually
   weekday-specific.

There is no historical backlog to validate this against on day one — the broader, generic
"trailing window of the last N same-weekday occurrences" the Phase 2 scoping doc's §1 (Memory)
originally imagined was never built beyond count-cycle's own narrower `classStreak`/`classSave`
(inventory-count coverage only). So Pre-Warn starts a real, durable history now, accumulated one
real `generate()` click at a time, and simply won't fire for most stores for the first several
weeks — the honest behavior, not a bug. Once enough real history exists, these numbers are worth
re-measuring against it, same as every other threshold in this codebase that started as a
reasoned number and was later tuned against real data (count-cycle.js's own `COVER_FRAC` history
is the precedent for that process).

## Cross-Role Relay — why it reuses The Save's ledger (Q3, verified)

Read `src/engine/recommendation-ledger.js`, `supabase/schema-recommendation-ledger.sql`, and the
real `saveRecommendation`/`updateRecommendationOutcome`/`loadOpenRecommendations` functions
(`src/lib/supabase.js`) before deciding. The schema is deliberately generic across `source`
values (`'sales_forecast'`, `'labor_tpph_forecast'`, and now `'huddle'` for The Save) specifically
so a new kind of tracked item is a new `source` value, never a new table — the schema's own
comment says exactly this. A relay item needs:

- A real `loc` to scope by → the table already has one (nullable, but always populated here).
- A short, human-readable text → `recommendation_text` already is one.
- An open/closed lifecycle with an explicit "someone acted on this" transition → the `status`
  enum (`'open'|'accepted'|'overridden'|'ignored'|'graded'`) already has one. `'accepted'` is the
  natural fit for "the AS marked it handled" — `updateRecommendationOutcome(dedupeKey,
  {status:'accepted'})` is the exact same call The Save's own accept/override UI already makes,
  just with no `accepted_value` (nullable, left `null` — a relay item has no "suggested number"
  to accept a different value for, and the column tolerates that).
- A stable idempotency key so re-generating the same day doesn't duplicate → `dedupe_key` + the
  existing unique index already provide this; `dedupeKeyFor()` (same file) already generalizes
  cleanly to `dedupeKeyFor('huddle_relay', loc, slugHeadline(headline), dateKey)`.

Nothing about a relay item needed a field the schema doesn't have, and nothing about the schema's
existing fields had to be stretched to fit. **Verdict: share, don't build a parallel mechanism** —
the Phase 2 doc's own §4 open question ("if [the AS can mark handled], this and The Save may want
to share one mechanism") resolves cleanly in the "share" direction, confirmed rather than assumed.

### Expiry (owner: "persists until invalid, not consumed on first view")

A relay item is never mutated by being rendered — only by an explicit "✓ Mark handled" click
(`status -> 'accepted'`) or by simply aging past `RELAY_EXPIRY_DAYS = 14` (`curated-home.js`),
after which it's filtered out client-side (never shown, never deleted) rather than mutated. 14
days is one extra week of grace beyond the Phase 2 doc's own worked example framing ("worth
raising this week") — an Area Supervisor who doesn't open every huddle note daily still gets a
real shot at it, the same "the day floats, give it a cycle plus grace" shape of reasoning
`count-cycle.js`'s `WEEKLY_DUE_DAYS` already uses for its own, unrelated 7-day cadence (not the
same constant, same shape of argument).

### The altitude ladder actually used (measured, not assumed)

The task's own illustrative example ("a DO's flagged note... surfaces inside that store's AS's
own next huddle note") reads like three tiers (DO above AS). The REAL ladder, measured directly
from `src/engine/curated-home.js`'s `ALTITUDE_BY_ROLE`, is two hops:
`store (gm/sm_am_dm/manager) -> patch (area_supervisor/om/do) -> district (vp/owner/admin)`.
`do` is deliberately collapsed into the SAME altitude as `area_supervisor` (owner-corrected
2026-11-11 fresh-eyes audit, same file) — same aggregation/grouping, a DO just sees more stores
via `accessible_locs`/RLS, not a separate narration tier. So Cross-Role Relay is built on the REAL
ladder — `district -> patch` and `patch -> store` (`ALTITUDE_NEXT_DOWN` in `curated-home.js`) —
and the task's "DO -> AS" example is the `district -> patch` hop in practice (a real DO account
sits on patch altitude, the RECEIVING side of that hop, same as an Area Supervisor). This is the
"Role-based altitude collapse" house rule applied as instructed: reusing `altitudeForRole`
verbatim rather than inventing a third tier for `do` specifically. Flagging this here per this
repo's own standing practice of naming a discrepancy between a doc's illustrative wording and the
real, measured code rather than silently reconciling it.

## Files

- `src/engine/huddle-pre-warn.js` — new. Pure pattern-detection engine (snapshot, append,
  candidates, facts-shaping), constants, reasoning in its own header comment too.
- `src/engine/huddle-narrative.js` — `buildHuddleFacts()` gets an additive 4th `extra` argument
  (`preWarnFacts`/`relayFacts`, both optional, both capped); new `relayCandidatesFor()` and
  `slugHeadline()`; voice prompts (`ALTITUDE_VOICE`) get two new shared lines
  (`PRE_WARN_LINE`/`RELAY_LINE`).
- `src/views/curated-home.js` — `HuddleNarrative`'s `generate()` loads/appends/persists the flag
  history, computes Pre-Warn candidates, loads/filters open relay items, creates next-altitude
  relay rows, and renders the relay list + "✓ Mark handled" action. Every new async step has its
  OWN try/catch (not just the outer one) — Pre-Warn/Relay are additive and must never block the
  core AI narrative if a read fails or a table isn't live yet.
- Tests: `src/__tests__/huddle-pre-warn-2026-12-10.test.js` (pure engine, 14 tests),
  `src/__tests__/huddle-narrative-2026-11-08.test.js` (extended — `buildHuddleFacts`/
  `relayCandidatesFor`/`slugHeadline` unit tests, plus real wired-level Pre-Warn and Cross-Role
  Relay tests against the real `CuratedHomePanel`/`HuddleNarrative`, 47 tests total in that file
  now). Also fixed a real, pre-existing cross-test localStorage leak in that same file (found
  while adding these tests — one earlier test set `mf_curated_home_operator_group` and never
  cleared it, silently changing `scopeKey` for every test declared after it).

## What this does NOT build (deliberately, per the task's own scope)

- No push/notification delivery for Pre-Warn — still gated on the separate, still-open
  schedule-aware notification timing question and on Movers Alerts staying paused, both untouched
  here.
- Movers Alerts itself — untouched, not read, not re-enabled.
- No new schema/DDL — both features ride entirely on `user_settings` and the already-live
  `recommendation_ledger`.
