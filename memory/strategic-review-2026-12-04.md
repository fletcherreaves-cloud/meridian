# Strategic review (2026-12-04) — Mise

Owner asked for a full review under standing executive authorization: what's been missed,
what deserves more weight, what should happen next. This is that review, grounded against
`memory/vision-and-roadmap.md` (the owner's own prioritized plan, written 2026-07-21/22/23)
compared to the actual current state of the repo, ~4.5 months later.

## Method

Read the vision doc in full, cross-checked each workstream against CLAUDE.md's current
Panels/Top-Priorities state and this session's own work, rather than reasoning from memory.
Deliberately did not mass-dispatch the Brigade for an open-ended "find things" sweep — the
project's own standing rule is measure, don't reason, and a vague audit mandate produces vague
findings. Named items below are specific and checkable.

## What's strong (say so plainly)

- Smart Targets' central question (do engineered forecast models beat simple trailing
  averages?) was settled decisively in July (v4.483: simple wins, 0 stores for engineered
  models) and **re-settled independently today** — Calloway re-ran the Period-Total Scoreboard
  unprompted-by-this-review and found the verdict had shifted (AE/DI/DOW now winning more),
  verified it live, and it was applied to production same-day (PR #2146). This is the system
  working exactly as the owner's "Working agreement" asked: flag drift, don't let a one-time
  verdict calcify.
- RBAC/RLS was actually exercised end-to-end with a real restricted test account and real
  production data (2026-10-16), not just reasoned about from the policy text.
- This session's reconciliation work (store tax rates, DoorDash pipeline, marketplace-
  facilitator FAQ correction) is some of the best-verified work in the project — primary
  sources fetched directly, re-measured against live Supabase, and a real self-made mistake
  (the $0.52 DoorDash figure conflation) was caught and corrected in the open rather than
  quietly fixed.

## Stale — fell through the cracks since July, no one decided to drop them

1. **DT/Speed-of-service weekly-trend chart by patch/store** — Workstream C's second
   "next-up," July 2026. Never built, never referenced again anywhere in CLAUDE.md or later
   changelogs. Small, scoped, simply forgotten.
2. **Panel effectiveness scorecard** — Workstream D. Modal *chrome* standardization shipped
   (ModalShell, PRs #102/#106, genuinely done). Scoring panel *content/flow quality* — "rate
   clarity, accuracy surfacing, mobile, flow; produce a scorecard + fixes," the owner's own
   words — was never started. ~94 panels, zero scored.
3. **Smart Targets v1** (`src/features/smart-targets.js`, dormant) — July's note said "decide
   which to retire." Still sitting unused, undecided, alongside the real v2 engine.
4. **Profit-Leak Index / Operational Coherence Score** — named explicitly as differentiators
   in the owner's own vision doc. Never built. Visit Readiness shipped instead and is
   genuinely valuable, but it's a different composite, not a substitute for these two. Worth
   a deliberate decision (still want them / formally retire the idea) rather than silent drift.

## One nuanced gap, stated honestly rather than claimed as resolved

The Graded-Visit Predictor's original ambition (Workstream E) was to **learn** the pattern
from historical CFV/RGR/EcoSure grade outcomes — find what a human reviewing the same data
wouldn't see. What shipped (Visit Readiness + the 2026-09-12 real-EcoSure-signal integration)
is a transparent, weighted rule-based composite scored against DEFAULT_TARGETS. It is real,
useful, and better than the proxy it replaced. It is **not** a model trained on the store's own
graded-visit history. If "discover what others miss" — the vision doc's own Workstream E
framing — is still the ambition, that specific piece is still open, not done. Do not conflate
"Visit Readiness shipped" with "the predictor was built"; they are different claims.

## Real money/compliance, not just technical debt

The Uber Eats municipal-tax finding from this session
(`memory/finding-marketplace-facilitator-faq-2026-12-04.md`,
`memory/finding-ok-fl-tax-remittance-responsibility-2026-12-04.md`) is a quantified, real
compliance question: tax collected from customers that Uber was never obligated to remit,
sitting in the owner's own payouts, that he may be responsible for filing himself
(`summarizeUberEatsFacilitatorRemittance`, "Self-Remit Remaining" in the Facilitator-
Remittance Isolation panel). This belongs in front of the owner's CPA this quarter — it should
not be left as background research that only exists in a memory file.

## Lower-priority, correctly-deferred, just naming so it doesn't silently vanish

- QSRSoft-vs-DoorDash net-vs-gross daily cross-check (`qsr_delivery_transactions_daily` vs
  DoorDash's own figures) — deliberately deferred in the DoorDash pipeline work, correctly so
  (shipping a comparison without understanding the definitional gap would have been wrong by
  construction). Still open.
- The ~33 credential-login QSRSoft scraping scripts, kept deliberately untouched per the
  owner's own "don't jeopardize access" decision following QSRSoft's security notice. That
  call stands. Worth a standing watch, not action: if QSRSoft's Native MCP Server ever expands
  its report coverage beyond Time Slice Summary / Service Time Statistics, some of those 33
  scripts become real migration candidates. Not urgent now — MCP covers 2 of many reports.

## Process observation (communication, not code)

The owner explicitly described himself as "a very overactive thinker" who opens new threads
readily (CLAUDE.md, 2026-10-19 communication-style note). Observed directly this session:
tax reconciliation, DoorDash pipeline, SAGE++ Tier 1, QSRSoft MCP connection, and The Pass's
Neural Link tab were all opened within a few hours, each a real and good idea. The risk isn't
starting too many threads — it's that a thread goes quiet and nobody circles back, exactly
the pattern that produced the four stale items above. Recommendation: a short version of this
review on a standing cadence (not just a one-time ask), so a forgotten item surfaces in weeks,
not months.

## What's being put to the owner, not decided unilaterally

Posted as real Decision cards on The Pass rather than a wall of text requiring a chat reply:
1. Priority order for the 4 stale items above (which first, if any).
2. Whether "discover what others miss" still means a learned predictor, or whether Visit
   Readiness's current form is considered close enough for now.
3. Retire Smart Targets v1, or keep it for a stated reason.

No Brigade station was dispatched speculatively for this review. The one concrete follow-on
worth a real dispatch — the panel effectiveness scorecard — is squarely Vera's remit (UI/UX)
and will be queued once the owner confirms it's a current priority, not assumed.

## Correction made alongside this review

`memory/vision-and-roadmap.md`'s Workstream E note ("BLOCKED on data (2026-07-23) — owner
doesn't have an EcoSure sample available yet") is stale and contradicted by CLAUDE.md's own
later record: a real EcoSure integration shipped 2026-09-12
(`memory/finding-ecosure-replaces-waste-proxy-2026-09-12.md`). Corrected in place rather than
left to mislead a future reader, per the project's own "fix the doc in the same pass" rule.
