---
name: pitch-chefs-table-round1
description: The Chef's Table (Rowan) — first round of landscape-scan pitches for Meridian, 2026-12-05. Ideation only, nothing built.
metadata:
  node_type: memory
  type: pitch
---

# The Chef's Table — Round 1 (2026-12-05)

**Who's writing this:** Rowan, Development Chef, The Chef's Table. This is a brand-new
department inside the Brigade — first job on the team. Unlike Kitchen Brigade (executes) or
Test Kitchen (audits what exists), The Chef's Table's job is to look outward: what's changed
in tooling/industry in the last year that this project hasn't caught up to, what adjacent
operators (retail, healthcare, other multi-location restaurant groups) do that McDonald's
franchise tooling doesn't, and what's bold enough to be worth a real scoping conversation.

**Ground rules I followed before writing a word of this:** read `CLAUDE.md` in full,
`memory/vision-and-roadmap.md` in full, and grepped/skimmed `memory/MEMORY.md`'s index plus
the 2026-12-04 strategic review and the SAGE++ Tier 1 plan, specifically to make sure nothing
below duplicates something already shipped, already decided against, or already an open
backlog item. Notably: Profit-Leak Index and Operational Coherence Score shipped this week
(v5.907) — not re-pitched. SAGE's agentic/tool-use direction (SAGE++ Tier 1, `sage_findings`)
is already underway — I avoided re-pitching "give SAGE more agency" in general and instead
picked a specific, narrower extension (pitch 4) that isn't what SAGE++ is already doing.
Forecasting-model work, composite indices, UI/access-control, and a home-screen effort are
all live Brigade work right now per my dispatch instructions — I steered away from those
domains entirely. This file is ideation + writeup only: no code, no schema, no panels. Nothing
under `src/` or `supabase/` was touched.

Five pitches below, ordered roughly cheapest/soonest to most speculative.

---

## Pitch 1 — Intervention Effectiveness Engine (does the coaching actually work?)

**The idea.** Right now Meridian is excellent at telling a GM *what's wrong* (Visit Readiness,
Needs Attention, Scanner, SAGE findings) and good at telling them *what to do* (the "say the
number and the decision" rule). It has no systematic answer to the next question: **did the
thing we told them to do actually move the number?** Build a generalized "intervention
effectiveness" measurement — when a coaching action, a schedule change, or a flagged
finding leads to a logged follow-up, measure the store's before/after change against a
control group of similar stores that didn't get the same intervention, the same way the
Competitive Closure Engine already measures a competitor's closure against district controls.

**Why now / why this project.** This is the single most direct answer to the owner's own
standing rule — *"a number nobody acts on is not a shipped feature."* Right now even an acted-
on number has no feedback loop proving it was worth acting on. It also directly extends the
2026-12-04 strategic review's own open question about the Graded-Visit Predictor ("learn the
pattern, don't just score against a fixed target") — this is a smaller, more general version of
that same ambition, applicable to every coaching action, not just graded visits.

**Buildability.** Mostly reuse, not invention. `src/engine/` already has: the DiD/control-group
methodology from `project-competitive-closure-engine.md`, the `org_events`/Event Impact
Registry pipeline (`log_event` SAGE tool, Quick-Capture), and `sage_findings`' brand-new
`confidence` field (measured/corroborated/hypothesis) which is exactly the epistemic honesty
this needs. The new piece is a generic "intervention" record (what was recommended, to whom,
when) and a scheduled re-measurement job — genuinely new, but narrow. Rough estimate: a real
2-3 week slice for a first metric (e.g., OT% after a staffing flag), not a multi-month build.

**Honest risk.** Attribution is hard with n=27 stores and messy real-world confounds (a GM
might act on five things at once); the control-group approach only works cleanly for
interventions that are store-specific and episodic, not district-wide policy changes. There's
a real chance the first few measurements come back "inconclusive, not enough signal" — which
is itself useful information, but the owner should know that's a likely early outcome, not a
build failure.

---

## Pitch 2 — Franchise Peer Benchmarking Network (multi-tenant, longer horizon)

**The idea.** Once a second trusted operator is on Meridian (already the stated near-term
deployment plan), the same anonymized, dollar-weighted aggregation primitives that already
underpin Workstream A (never-average-averages, cross-source reconciliation) could support an
**anonymized cross-operator benchmark**: "your labor % this period vs. the 25th/50th/75th
percentile of comparable franchise operators on the platform," never any single other
operator's raw numbers. This is standard practice in other multi-location-operator software
(MGMA-style benchmarking in medical practice management, retail buying-group benchmarking
consortia) and is a genuine moat if Meridian ever has more than one tenant's worth of data.

**Why now / why this project.** This is explicitly a "why this project" idea, not a generic
SaaS feature — Meridian already has exactly the computational primitives (dollar-weighting,
district-vs-store peer-anchor logic from Smart Targets Model v2) that a benchmarking engine
needs; the hard analytical part is already proven. The business case is also inseparable from
the stated P4 "multi-tenant" roadmap step — if any schema/architecture decision happens now for
"a second trusted operator," building it with eventual cross-tenant aggregation in mind (even
if the feature itself stays off) avoids a second migration later.

**Buildability.** This is the most speculative pitch here on a build-it-now basis — it needs
real data from a genuine second-and-third operator before a percentile has any statistical
meaning (n=2 tenants tells you nothing). What's realistic *now* is architectural: make sure the
multi-tenant `org_id` design (already flagged as needed in Workstream F) doesn't accidentally
foreclose a later anonymized-aggregate-read path, and nothing more. Treat the actual
benchmarking feature as 1-2+ years out, gated on tenant count and, bluntly, on a real privacy/
consent framework with each operator (this cannot ship as "we quietly pooled your numbers").

**Honest risk.** This is the one pitch here that is genuinely 5-years-out-shaped if the
business doesn't land more operators quickly, and it requires a legal/consent framework before
any aggregate number crosses a tenant boundary, which is a real cost center, not just
engineering. Don't build the feature; just don't architect against it.

---

## Pitch 3 — Operational ROI Sandbox for emerging QSR AI (voice ordering, lane-vision, kiosks)

**The idea.** AI drive-thru voice ordering (SoundHound, Presto Voice, Hi Auto) and computer-
vision lane/queue analytics are genuinely hot in QSR right now — not hype, real vendors with
real deployments at scale across the industry in 2025-2026. Meridian shouldn't try to *build*
voice AI or computer vision (expensive, out of scope, not this project's core competency). But
it's extremely well positioned to be the **decision-support layer** for evaluating whether to
adopt one of these at a pilot store: reuse the exact same control-group/DiD measurement from
the Competitive Closure Engine to measure a pilot store's speed-of-service, labor%, and order
accuracy against a matched control group of non-pilot stores, before and after a vendor
deployment — a rigorous answer to "is this worth the subscription cost" instead of a vendor's
own marketing numbers.

**Why now / why this project.** The owner is a 33-year operator who explicitly wants decisions
backed by real numbers, not vendor claims. Every input this needs — DT/OEPE/KVS speed by
station, labor %, OSAT — is already live, auto-pulled data (Speed-of-Service panel, Signals).
This turns a hot industry trend into a Meridian-native measurement exercise rather than a
build-your-own-AI distraction.

**Buildability.** Low — this is almost entirely a measurement framework reusing existing data
and the existing DiD methodology (same reuse as Pitch 1), applied to a vendor pilot instead of
an internal intervention. Genuinely new: a clean way to mark a store as "in pilot, as of
[date], testing [vendor]" so the before/after window is explicit. Could plausibly share
infrastructure with Pitch 1's intervention engine rather than being built twice.

**Honest risk.** This only has value once there's an actual vendor pilot to measure — it's a
measurement tool waiting for a business decision, not something that proves its worth sitting
idle. Worth having ready/scoped, not worth building speculatively before a pilot store is
actually lined up.

---

## Pitch 4 — Ground SAGE's coaching advice in the real McDonald's OS&P/BOS standards

**The idea.** SAGE already does retrieval-augmented answers against two internal knowledge
bases (`search_qsr_kb` — QSRSoft's own Help Center docs, `search_project_memory` — this repo's
`memory/` notes). It has no knowledge base of the *external* standard its numbers are actually
graded against — McDonald's own Operations & Procedures / BOS standards that CFV/RGRV/EcoSure
visits enforce. Adding that corpus would let SAGE answer "why does this matter" with the actual
corporate standard behind a metric, not just an internally-derived heuristic — directly serving
the "say the number and the decision, without losing depth" rule, because the standard IS the
authoritative "why," not a paraphrase of it.

**Why now / why this project.** This is a narrow, deliberate extension of a RAG pattern that
already exists and already works (`search_qsr_kb`) — not a new agentic capability, so it's a
genuinely different, smaller ask than what SAGE++ Tier 1 is already building. It compounds with
Visit Readiness directly: right now Visit Readiness scores against `DEFAULT_TARGETS` (Meridian's
own numbers); this would let it also cite the actual corporate standard a GM will be graded
against on a real visit.

**Buildability.** Same shape as the existing `qsrsoft_kb` ingestion — a document corpus +
embedding/search, reusing infrastructure that already exists and already works. The real
constraint isn't engineering, it's **sourcing**: getting a legitimate, current copy of the
actual OS&P/BOS manuals (these are McDonald's Corp intellectual property, not public documents)
and keeping them current as they're revised. That's an owner-side licensing/access question,
not a code question — flag it honestly rather than assuming a PDF drop solves it.

**Honest risk.** If the sourcing question can't be cleanly resolved (no legitimate access to a
current manual, or a redistribution restriction), this doesn't ship — and that's a real
possibility, not a formality. Worth a one-line check with the owner on whether he already has
legitimate access to current manuals before scoping this any further.

---

## Pitch 5 — IoT cold-chain/sensor pilot to close the stated Cleanliness gap

**The idea.** Visit Readiness's own panel description names "Cleanliness = acknowledged data
gap" — explicitly. Retail and grocery cold-chain operators have mature, cheap IoT sensor
deployments (walk-in cooler/freezer temp loggers, handwash-station usage counters) that feed
compliance dashboards continuously instead of relying on a periodic visit snapshot. A one-store
pilot of a few off-the-shelf temp/usage sensors feeding into Meridian would directly convert an
*acknowledged, named* gap into a live data stream, the same way EcoSore replaced the waste/
variance proxy for food-safety scoring in September.

**Why now / why this project.** This is the one pitch here that's explicitly closing a gap the
project has already named out loud, rather than proposing a new one — low risk of being "a
number nobody acts on," because the decision it feeds (pass/fail risk on a real health/
cleanliness standard) is already a decision the GM and owner care about.

**Buildability.** Real, but the slowest of the five to start — this is the only pitch here with
a hardware/capital component (sensor devices, a gateway, a vendor API or direct integration),
not pure software. The ingestion/storage side is the easy, familiar part (another Supabase
table + RLS, same pattern as every other stream); the new work is picking a sensor vendor with
a usable API and running a single-store pilot long enough to see if the data is worth having
before any wider rollout.

**Honest risk.** This is a genuine "spend real money to find out" pilot, not a software
afternoon — scope it as exactly that (one store, a few sensors, a defined evaluation window)
rather than a district-wide rollout from day one. If the pilot store's data doesn't move the
Visit Readiness food-safety score in a way that's meaningfully different from the EcoSore-
driven score it already gets, that's a valid "not worth it" outcome and should be treated as
one.

---

## Summary table

| # | Pitch | Buildability | Horizon |
|---|---|---|---|
| 1 | Intervention Effectiveness Engine | Mostly reuse (DiD methodology, `org_events`, `sage_findings`) | 2-3 weeks for a first metric |
| 2 | Franchise Peer Benchmarking Network | Architecture-now, feature-later | 1-2+ years, gated on tenant count |
| 3 | ROI Sandbox for emerging QSR AI (voice/vision vendors) | Low — reuses Pitch 1's measurement core | Ready when a pilot exists |
| 4 | Ground SAGE in real McDonald's OS&P/BOS standards | Reuses existing RAG pattern; sourcing is the real gate | Weeks, if sourcing resolves |
| 5 | IoT sensor pilot for the stated Cleanliness gap | Software is easy; hardware/capital is the real cost | One-store pilot, defined window |

None of these are scoped for a build yet — that's the owner's call. Happy to go deeper on
whichever one(s) land.
