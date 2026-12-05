---
name: finding-cfv-experiment-result-2026-12-05
description: Result of the bounded CFV-only logistic-regression experiment the owner greenlit on 2026-12-04, scoped per memory/finding-graded-visit-predictor-scoping-2026-12-04.md §3/§4. Re-measured the CFV ceiling on the current 229-visit set (ICC=0.087, ceiling~0.295, now permutation-significant at p~0.013 vs the prior 217-visit p=0.092). The logistic regression does NOT beat the shipped fixed-weight Visit Readiness composite on a 2026 temporal holdout -- confirms the scoping finding's prediction. Trains/tests on pre-2027 flat pass/fail grading only; says nothing about the 2027 partial-credit curve.
sensitivity: open
metadata:
  node_type: memory
  type: finding
---

# CFV logistic-regression experiment — result (2026-12-05)

## What this is

The one bounded experiment `memory/finding-graded-visit-predictor-scoping-2026-12-04.md` (§3/§4)
recommended instead of building the full vision-doc "learned Graded-Visit Predictor" — greenlit by
the owner the same day it was posted to the team board: *"1, sounds intriguing and I agree with
Finch! He did great work."* Option 1 was *"greenlight the one-day CFV experiment."*

**This is that experiment, nothing more.** No new panel, no new table, no production code reads
its output. The standalone script is `scripts/cfv-logistic-experiment.mjs`. It is not wired into
any GitHub Action and should not be — it is a one-shot analysis, re-run by hand if ever revisited.

**Scope held exactly as specified:**
1. CFV only, binary classifier (pass/fail), not EcoSure/RGR, not a continuous score.
2. Logistic regression only — no tree ensemble.
3. Features = Visit Readiness's own SPEED/ACCURACY/QUALITY/LEADERSHIP sub-scores, via the real
   `subScore()` export from `src/engine/visit-readiness.js` — not a re-derived feature set.
   `QUALITY`/`LEADERSHIP` had to be exported from that file to make this possible (`SPEED`/
   `ACCURACY` were already exported for `composite-indices.js`, v5.907); no other change to that
   file's logic.
4. Leak-free: every feature is computed "as of" that visit's own date via `subScore`'s `asOfMs`
   parameter — the exact mechanism `backtestFoodSafetyProxy` (same file) already uses for EcoSure
   — with a fresh cache object per visit, per that function's own documented contract.
5. Temporal train/test split (train on 2023–2025, test on 2026) — never a random k-fold.
6. Reported directly against a freshly re-measured CFV ceiling (not the stale 2026-08-22 number).
7. Coefficients reported as "moved with pass/fail historically," never as causal levers.

## Data used — measured live, credential-named

**Credential: `SUPABASE_SERVICE_ROLE_KEY` (service-role, bypasses RLS).** `graded_visits`:
`content-range: 0-0/597` total, **229 of which are `report_type='CFV'`** — pass=163, fail=66,
28.8% fail rate, confirmed live and matching the scoping finding's own count exactly. `pass`
matches `score >= 80` with **0 mismatches across all 229 rows** (confirmed programmatically, not
assumed).

Source streams pulled live for the sub-score features (all via the service-role key, a 2022-10-01
→ 2026-09-20 window — wide enough to cover every visit's own 45-day/1095-day leak-free lookback):

| table | rows fetched | feeds |
|---|---|---|
| `qsr_daily_activity_rollup` | 37,136 | SPEED (oepe/kvst/r2p/park), LEADERSHIP (tpph) |
| `qsr_cash_sheet` | 37,116 | ACCURACY (tRedA) |
| `ctrl_rows` | 34,958 | ACCURACY (tRedA fallback), LEADERSHIP (labor %, tpph fallback) |
| `ops_rows` | 34,728 | SPEED fallback (oepe/park/kvst/r2p) |
| `qsr_fob` | 25,263 | QUALITY (comp/raw waste, via the derive ratio fallback) |
| `lifelenz_schedule` | 15,496 | LEADERSHIP (schedule gap vs ideal) |
| `smg_fullscale` | 1,098 | ACCURACY (accB2B/problem), QUALITY (osat) |

**Sub-score coverage: 0 of 229 visits had a fully-missing SPEED, ACCURACY, QUALITY, or LEADERSHIP
area as of their own visit date.** Every visit got a real, leak-free value for all four areas —
coverage was not the limiting factor in this result.

The data-loading layer in the script duplicates three small, unexported transforms from
`src/lib/supabase.js` (`_qsrActFromSummed`/`_finalizeQsrAct`'s oepe/r2p/kvst/tpph/park formulas,
`loadOpsCashSheet`'s tRedA formula, `loadLifeLenzSchedule`'s schedule-gap formula) because a
standalone Node script cannot import that file (it builds its Supabase client from
`import.meta.env.VITE_*`, a Vite-only binding, under the anon key). Every other table's mapping is
a straight snake_case→camelCase rename matching that file's own loaders exactly. The *scoring*
logic itself (`subScore`, the SPEED/ACCURACY/QUALITY/LEADERSHIP spec arrays) is 100% the real,
unmodified production code — nothing about the composite's own math was re-derived.

## CFV ceiling, re-measured on the current 229 visits

Same method as `memory/finding-cfv-predictability-ceiling-2026-08-22.md` used on 217 visits
(one-way ANOVA ICC across 27 stores + a 5,000-shuffle permutation test):

| | 2026-08-22 (n=217) | 2026-12-05 (n=229, this file) |
|---|---|---|
| ICC | 0.087 | **0.0871** |
| F | 1.76 | **1.81** (F(26,202)) |
| permutation p | 0.092 (not significant) | **~0.013** (significant — varies ±0.002 run to run, Monte Carlo) |
| ceiling (√ICC) | ≈0.30 | **0.295** |

**The ceiling itself is essentially unchanged** — 12 more visits moved ICC from 0.087 to 0.0871,
nothing. **What DID change: the between-store effect is now statistically significant** (p~0.013
vs the prior p=0.092). Read together with an unchanged ICC, this says the same thing the prior
file said, now with tighter evidence: there is a real, small, between-store effect (~8.7% of
variance), and the ceiling for any store-level predictor is still ~0.30, not higher. **This does
not reopen "worth building the full system" — a significant-but-small effect is still a small
effect**, and the `CFV_CORRELATION_CEILING = 0.30` constant in `src/engine/visit-readiness.js`
remains an accurate approximation; no code change recommended from this alone.

## The experiment's own result

Temporal split at 2026-01-01: **train n=170** (2023-01-18 → 2025-11-20, 74.7% pass rate), **test
n=59** (2026-01-14 → 2026-09-11, 61.0% pass rate — matching the scoping finding's own observation
that 2026 is a genuinely worse year for CFV).

Logistic regression (standardized features, L2=0.05, 4000 iterations batch gradient descent) —
coefficients, reported as correlational associations only, never as coaching levers:

| feature | weight |
|---|---|
| speed | **+0.438** |
| accuracy | +0.013 |
| quality | +0.074 |
| leadership | +0.082 |
| intercept | 1.140 |

The model concentrated almost all its weight on `speed`, pushing `accuracy`/`quality`/
`leadership` close to zero — effectively collapsing toward a speed-only classifier, a materially
narrower read than the shipped composite's 35/30/20/15 split across all four areas.

**Test-set result (n=59, held out, never touched by training):**

| | Spearman(pred, actual score) | 95% CI | AUC | Accuracy |
|---|---|---|---|---|
| Ceiling (this set) | ≤ 0.295 | — | — | — |
| **Logistic regression** | 0.18 | [-0.08, 0.42] | 0.64 | 61.0% |
| **Fixed-weight composite** (same leak-free sub-scores, production weights) | 0.38 | [0.14, 0.58] | 0.75 | 72.9% |
| Majority-class baseline | — | — | — | 61.0% |

(Exact run-to-run numbers vary slightly on the 3rd decimal because the permutation test and
gradient descent have no fixed random seed — e.g. one run gave logreg Spearman 0.1803/AUC 0.6377,
another 0.1929/AUC 0.6473. The ranking and the qualitative conclusion below are stable across
runs.)

**Honest reading of the CIs:** both Spearman estimates have wide confidence intervals at n=59 and
both overlap the re-measured ceiling (0.295) and each other. This is not a precise, publishable
difference — it is a single point-estimate comparison on one 59-visit holdout. The logistic
regression's accuracy (61.0%) is **no better than the majority-class baseline** (always predict
"pass," also 61.0%) — it added nothing a coin-flip majority rule didn't already give. The
composite's accuracy (72.9%) and AUC (0.75) are clearly ahead on this specific split, but "clearly
ahead on this specific 59-row split" and "proven better in general" are different claims; the CI
width means a second holdout could narrow or widen the gap.

## Verdict

**The logistic regression does not beat the shipped fixed-weight composite, and the finding
file's own prediction is confirmed:** the composite was already estimated at ~78% of the
measured ceiling using HAND-SET weights; giving a model 170 rows of CFV history to *learn* better
weights produced a worse classifier on held-out 2026 data, not a better one. The model's own
coefficients hint at why — it over-concentrated on speed and effectively discarded the other three
areas, the kind of overfit-to-training-noise behavior the scoping finding warned a model would be
prone to at this sample size, even with the simplest possible model (plain logistic regression,
no tree ensemble).

**This closes the loop on the one open empirical question the scoping finding left:** "does
learning beat the hand-tuned composite for CFV specifically?" **No, not on this evidence.** Per
that finding file's own framing, this IS the final word on Workstream E's CFV half — EcoSure/RGR
stay rule-based composites indefinitely (unchanged, not re-opened by this result; their
minority-class fail-rate problem — 4.3% and 2.2% — is a different and larger obstacle than
anything measured here).

**What does NOT change as a result of this experiment:** Visit Readiness's shipped composite,
its weights, `CFV_CORRELATION_CEILING`, any panel, any table. The only production-code change is
exporting `QUALITY`/`LEADERSHIP` from `src/engine/visit-readiness.js` (pure reuse plumbing, no
logic change) so this script could call the real scoring engine instead of re-deriving it.

## 2027 grading-rules caveat — read before citing this anywhere

**This entire experiment trains and tests on the CURRENT, pre-2027 flat pass/fail CFV grading
rule (score ≥ 80).** The owner has flagged (2026-12-05, full detail still pending) that CFV/RGR
are moving to a new partial-credit grading curve starting 2027, and EcoSure drops to 2 visits/year
(1 announced H1, 1 unannounced). **Nothing in this experiment — the ceiling re-measurement, the
logistic regression, the composite comparison — reflects that new curve in any way.** A different
grading rule could change the outcome's own noise structure entirely (a partial-credit score may
have a different between-store ICC than a flat pass/fail threshold does), so this result predicts
nothing about model performance under 2027-forward grading. If/when the 2027 rules are fully
specified, this would need to be re-run from scratch against the new outcome definition, not
patched.

## Reproducing this

`node scripts/cfv-logistic-experiment.mjs` with `SUPABASE_SERVICE_ROLE_KEY` and
`VITE_SUPABASE_URL` set (same credentials every pull script in `scripts/` uses). Prints the full
report plus a JSON summary block at the end. Two sources of run-to-run variation, both already
noted above: the ICC permutation test (5,000 random shuffles, no fixed seed) and the logistic
regression's gradient descent initialization/path — neither changes the qualitative conclusion.
