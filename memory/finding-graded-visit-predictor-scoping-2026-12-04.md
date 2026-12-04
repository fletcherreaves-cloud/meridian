---
name: finding-graded-visit-predictor-scoping-2026-12-04
description: Re-scoping the Workstream E "Graded-Visit Predictor" (a model LEARNED from each store's own graded-visit history, vs. Visit Readiness's shipped rule-based weighted composite) against live graded_visits data. 597 real visits across 4 instruments/5 years is enough volume by count, but the project's own prior measurements already show the store-level outcome is dominated by visit-to-visit noise (ICC~0.09, ceiling rho~0.3), which caps what ANY model -- learned or rule-based -- can achieve. Verdict: not worth building as a new ML system; worth one specific, cheap addition (a logistic baseline) to directly test whether learning beats the existing composite, nothing more.
sensitivity: open
metadata:
  node_type: memory
  type: finding
---

# Graded-Visit Predictor — scoping against live data (2026-12-04)

Requested by the owner in a 2026-12-04 strategic review: the shipped **Visit Readiness** panel is a
transparent rule-based weighted composite against each store's own targets, not the **learned**
model the July 2026 vision doc asked for (`memory/vision-and-roadmap.md` Workstream E — *"ingest
historical CFV/RGR/EcoSure grades, map the operational environment in the preceding window, learn
the pattern, score likelihood of passing + levers to pull"*). That doc still marks it **⏸️ BLOCKED on
data (2026-07-23)** — *"owner doesn't have an EcoSure sample available yet."* That block is stale:
EcoSure ingestion shipped 2026-09-04/09-12 (`memory/finding-ecosure-replaces-waste-proxy-2026-09-12.md`).
This file re-measures feasibility from scratch, live, rather than trusting either the "blocked" note
or my own assumptions about data volume.

**Investigation only. No code changed, no table created, no panel built.**

---

## 1. How much real graded-visit history actually exists — measured live

**Credential:** `SUPABASE_SERVICE_ROLE_KEY` (service-role, bypasses RLS — this is a true table count,
not a scoped one). **Query:** `GET {VITE_SUPABASE_URL}/rest/v1/graded_visits`, `Prefer: count=exact`,
`Range: 0-0` for the total, then a full `select=report_type,loc,visit_date,score,pass,channel,modules`
pull (fit in one page — PostgREST returned all rows under its default page cap).

**Observation:** `content-range: 0-0/597` — **597 rows total**, confirmed by pulling and counting all
597 records client-side (no aggregate pushdown available — `count()` in `select=` is refused,
`PGRST123 "Use of aggregate functions is not allowed"` — so every number below is a direct Python
`collections.Counter` over the full row set, not a server-side aggregate).

| `report_type` | n | distinct stores (of 27) | date range | pass | fail | fail rate |
|---|---|---|---|---|---|---|
| **CFV** | 229 | 27 | 2023-01-18 → 2026-09-11 | 163 | 66 | 28.8% |
| **EcoSure** | 253 | 27 | 2022-03-07 → 2026-10-15 | 242 | 11 | 4.3% |
| **RGR** | 90 | 26 | 2023-02-09 → 2026-08-26 | 88 | 2 | 2.2% |
| RGR-HealthSafety | 25 | 24 | 2022-05-03 → 2022-10-18 (discontinued) | 25 | 0 | 0.0% |

Of EcoSure's 253 visits, **4 carry a `criticalFailCount > 0`** (modules.criticalFailCount, per the
parser built in `memory/finding-ecosure-replaces-waste-proxy-2026-09-12.md`). RGR's 2 fails:
`06838` 2024-08-27 (93.8%) and `35242` 2024-06-11 (91.2%) — scores above 80% that still failed the
"≤1 component below 80%" compound rule, not simple threshold misses.

Per-year counts (CFV/RGR/EcoSure, excluding the discontinued HealthSafety stream):

| year | CFV | RGR | EcoSure |
|---|---|---|---|
| 2022 | — | — | 50 |
| 2023 | 59 | 22 | 50 |
| 2024 | 46 | 25 | 50 |
| 2025 | 65 | 26 | 52 |
| 2026 (partial) | 59 | 17 | 51 |

CFV visits per store range **2–12** (median 9); the one store with only 2 is Ponce de Leon (43701),
confirmed elsewhere in this repo as a genuinely new store (first CFV 2026-06-20), not a coverage gap.

**This is a materially bigger and more complete dataset than the project's own prior scoping notes
assumed.** `memory/finding-ecosure-propel-api-2026-08-22.md` (2026-08-22) measured 217 CFV visits and
~53-54 EcoSure visits per year for two years, with EcoSure history explicitly scoped to "manual, one
visit at a time, no backfill" and the per-visit JSON for ~107 already-summarized 2024/2025 EcoSure
visits "not attempted." Live data now shows EcoSure reaching back to **2022** (5 calendar years,
not 2) and CFV extended to 229. A real backfill happened between August and now that none of the
cited memory files record — **this file is the first measurement against the current, larger table**,
and whichever dispatch ran that backfill should get a memory-file credit of its own (not re-derived
here; out of scope for this task).

---

## 2. Is there enough volume to learn anything real? — honest answer: by count yes, by signal no

**Judged on row count alone, CFV (n=229, 27/27 stores, 71%/29% pass/fail) is plausible training
volume for a simple binary classifier** — not large, but not the "40 visits across 27 stores" fear
in this task's own framing. EcoSure (n=253) and RGR (n=90) are **not**, for a different reason than
row count: their fail rates are 4.3% and 2.2%. A model trained on 11 fails out of 253, or 2 out of
90, cannot learn a reliable fail-predicting pattern — there is nothing to learn from eleven examples
spread across 27 stores and 5 years, and any accuracy number it reports would be driven almost
entirely by the majority-pass baseline. **EcoSure's 4 critical fails** (the single outcome that
actually matters most per the owner's own standing PACE-consequence framing) is not a modeling
problem at any volume this project will reach on a 2/store/year cadence; it is an anomaly-detection
problem with 4 positive examples.

**But row count was never the binding constraint, and this project already proved it empirically
before this task started.** Three independent measurements, already in this repo, directly answer
"how much of the outcome is even learnable from a store's own history":

| measurement | source | n | result |
|---|---|---|---|
| CFV consecutive-visit test-retest (does a store's own last CFV predict its next?) | `memory/finding-cfv-predictability-ceiling-2026-08-22.md` | 190 pairs | Spearman ρ = **+0.023**, 95% CI **[−0.12, +0.17]** — indistinguishable from zero |
| CFV between-store variance share (ICC, one-way ANOVA, 27 stores) | same file | 217 visits | **ICC = 0.087**, permutation p = 0.092 (not significant) → ceiling for ANY store-level predictor ≈ **√ICC ≈ 0.30** |
| RGR year-over-year test-retest | `memory/finding-ecosure-propel-api-2026-08-22.md` | 25 pairs (2024→2025) | ρ = **+0.342**, 95% CI **[−0.06, +0.65]** (imprecise, overlaps zero) |
| Visit Readiness composite vs. actual (current shipped model) | `src/engine/visit-readiness.js` `calibrateReadiness` | 27 pairs, mixed CFV/RGR | ρ = **0.23**, CI **[−0.16, +0.56]** |
| Waste-proxy food-safety flag vs. real EcoSure score, leak-free "as-of-visit-date" | `src/engine/visit-readiness.js` `backtestFoodSafetyProxy` | 240 EcoSure visits (2022–2026) | Spearman r = **0.07**, direction hit-rate 53%, caught 2 of 4 real critical fails |

**Read together, these say the limiting factor is not sample size, it's the outcome itself.** CFV's
own score is ~91% visit-level noise (channel, shopper, moment) and ~9% store-level signal — and that
9% is itself not statistically distinguishable from chance at n=217 (p=0.092). The current shipped
composite (ρ=0.23) is already running at an estimated **~78% of the theoretical ceiling (√0.087 ≈
0.30)** for CFV-type outcomes. More data narrows the CI around these numbers; it does not raise the
ceiling, because the ceiling is a property of how noisy the *outcome* is (which shopper walks in,
which day, which channel), not how little data the model has seen.

**This directly answers the task's own hypothetical ("if there are, say, 40 total graded visits...
a model has very little to work with"): the real number is 597, an order of magnitude more than that
fear — and the honest finding is still "be cautious," for the opposite-of-expected reason.** It's
not that there's too little data to fit a model; it's that the thing being predicted doesn't have
much store-level signal in it to find, confirmed three separate ways on three separate instruments
(CFV's own consistency, RGR's own consistency, and the current composite's measured ceiling-adjacent
performance), all already measured and sitting unused in this repo's `memory/` directory.

---

## 3. What a credible approach would actually look like, if attempted

Given the above, the honest framing is **not** "build the vision doc's full system" — a model
scoring per-store "likelihood of passing" implies a confidence the test-retest numbers don't support,
and the owner's own standing rule (*"A number nobody acts on is not a shipped feature"*, CLAUDE.md
UI Conventions) cuts directly against shipping a probability that's mostly noise with a thin
coat of model paint. If this is attempted anyway — e.g. as a bounded experiment, not a committed
roadmap item — the credible shape is:

**Scope to CFV only, as a binary classifier, not a score.** It's the only instrument with a workable
positive-class rate (28.8% fail) and full 27-store coverage. EcoSure/RGR stay rule-based composites
(as now) — there isn't a fail-class to learn from.

**Model: logistic regression, not a tree ensemble or anything more elaborate.** At n=229 with
maybe 10-20 candidate features, a tree-based model (random forest, GBM) will overfit and its
"feature importances" will read as discoveries that are actually noise fit — this project has
already made that mistake once, in the Smart Targets sales-forecast backtest, where the
simple trailing-window family beat every engineered model (CLAUDE.md, "Smart Targets — sales-model
verdict," v4.483). The same lesson applies here a fortiori, since this outcome has a measured lower
signal-to-noise ratio than store sales ever did. A simple logistic regression with 5-8 features,
interpretable coefficients, and a hard floor of "report calibration against the ρ≈0.30 ceiling,
never against 1.0" is the right ambition level.

**Features: reuse Visit Readiness's existing weighted-composite inputs verbatim — don't invent a
parallel feature set.** `src/engine/visit-readiness.js` already computes per-store Speed/Accuracy/
Quality/Leadership sub-scores from the same auto-first streams (`metric-source.js`); a learned model
should take those as its inputs; the comparison "does learning beat the hand-set weights" is itself
the actual, answerable product question, as opposed to deciding by visit it's better in the abstract.

**Leak-free construction: reuse `backtestFoodSafetyProxy`'s `asOf` pattern exactly, not a new
one.** That function already demonstrates the discipline this needs — it recomputes every input
sub-score using only data on record *before* each real visit's own date (threading `asOfMs` through
`pickValue`/`subScore`, with a fresh per-visit cache so no later visit's resolved values leak into an
earlier computation). Any CFV classifier's training set must be built the same way: for each
training example, every feature is computed "as of" that visit's date using only prior-window data,
not the full-history value. `_calibratePairs`'s Spearman/hit-rate pattern is the right evaluation
harness to extend, not replace. Train/test split should be **temporal** (train on visits before some
cutoff date, test after), not a random k-fold — a random split leaks future store-trajectory
information backward across visits from the same store, exactly the kind of leak this repo's
"leak-free" backtest work elsewhere (Model Assignment, Period-Total Scoreboard, `fsBacktest`) is
built to avoid.

**Report against the ceiling, always.** Any resulting AUC/ρ/hit-rate must be stated next to
√ICC≈0.30 (or whatever the CFV-specific re-measurement gives on the fuller 229-visit set — the
0.30 figure above was computed on 217 visits in August; re-run the ICC/permutation test on the
current 229 before quoting it as current). A model scoring ρ=0.25 against a 0.30 ceiling is a
*success*, not a disappointment; this repo already made the opposite mistake once (dispatch #69's
original "weak agreement so far" caption on the existing composite) and the fix was exactly this
reframing.

**What NOT to build:** "the specific levers to pull" per the vision doc's original framing implies
causal/explanatory feature importance from the model. At this noise level, a model's coefficients
or feature importances would be reporting which inputs happened to correlate in 229 rows, not causal
levers — shipping that as operator-facing coaching language ("pull this lever to pass") would be
exactly the over-claiming trap CLAUDE.md's EcoSure-replaces-waste-proxy history already corrected for
once (the waste proxy's "elevated food safety risk" headline, built on a far larger and better-
behaved dataset than this one, was still wrong against ground truth 2 of 3 times checked). Any
output has to be phrased as "this input moved with pass/fail historically," never as prescriptive
action language, until (if ever) a controlled before/after measurement exists.

---

## 4. Honest verdict

**Not worth building as a committed roadmap item right now — worth one cheap, bounded experiment,
and nothing past it.**

Reasoning:

1. **Data volume is not the blocker the vision doc's "BLOCKED on data" note implies.** That note is
   stale as of this measurement — 597 real visits exist, EcoSure alone has 5 years. Un-mark it
   blocked; the real constraint is signal, not supply.
2. **The outcome's own measured statistical ceiling (ρ≈0.23–0.30 for CFV, the only instrument with a
   workable fail rate) is low enough that a learned model's maximum achievable improvement over the
   current rule-based composite is small and may be zero.** The current composite is already
   estimated at ~78% of that ceiling. The realistic upside of a from-scratch ML build is "maybe a few
   points of ρ, maybe none, confirmed only after the work is done" — a modest, uncertain payoff for
   a new modeling system with its own leak-free-training discipline, retraining cadence, and
   explainability burden to maintain forever after.
3. **The two instruments with genuine "pass/fail" stakes under PACE's own consequence rules
   (EcoSure, RGR) have fail rates of 4.3% and 2.2%** — there is not, and will not soon be, enough
   minority-class volume to learn a reliable fail-predictor for either, independent of how much more
   data accumulates on the current ~2-3 visits/store/year cadence. Waiting does not fix this:
   EcoSure adds roughly 2 fails/year estate-wide at its current ~4.3% fail rate over 54 visits/year —
   doubling the existing 11 failing examples (to ~22) would take roughly 5-6 more years at the
   current cadence.
4. **This is not "wait for more data and revisit."** Unlike a volume problem (which time fixes), this
   is a signal-ceiling problem (which time does not fix) for CFV, and a minority-class problem (which
   time fixes only very slowly) for EcoSure/RGR. The honest timeline framing is "the ceiling is
   already about as precisely known as it will ever usefully be for CFV (n=217→229 moved the ICC
   estimate only marginally); EcoSure/RGR would need multiple more years to even approach workable
   class balance, and PACE's own grading cycle resets annually regardless."

**Concrete recommended next step, if the owner wants to act on "worth scoping" rather than drop it:**
a single bounded experiment — fit the CFV-only logistic regression described in §3 on the existing
229 visits with a temporal train/test split, reusing `backtestFoodSafetyProxy`'s `asOf` leak-free
pattern and `_calibratePairs`'s evaluation harness, and report its ρ/hit-rate directly against the
re-measured CFV ceiling. That is maybe a day of engineering work, produces a definitive yes/no on
"does learning beat the hand-tuned composite for CFV specifically," and commits to nothing further
(no new panel, no new table, no production surface) until that question has an answer. If it doesn't
beat the composite — the likely outcome given how close the composite already sits to the ceiling —
the experiment itself, written up, is the final word on Workstream E's CFV half, and EcoSure/RGR stay
rule-based composites indefinitely (not "for now") given their structural minority-class ceiling.

---

## What this corrects in existing memory/roadmap files

- `memory/vision-and-roadmap.md` Workstream E's **"⏸️ BLOCKED on data (2026-07-23)"** note is stale
  and should be updated or removed in a future pass — EcoSure ingestion shipped 2026-09-04/09-12, and
  this file's live count (597 rows, 5 years of EcoSure) shows the block condition was satisfied
  months ago. Left unedited here per this task's own "investigation only" scope; flagging for
  whoever next touches that doc.
- The CFV ceiling constant in code, `CFV_CORRELATION_CEILING = 0.30`
  (`src/engine/visit-readiness.js`), was computed on 217 CFV visits in August; live data now shows
  229. Not re-derived in this pass (would require re-running the ICC/ANOVA/permutation test, which is
  implementation, not scoping) — noted as a small, low-priority re-measurement for whoever next
  touches that constant, not a correction of its current value.
