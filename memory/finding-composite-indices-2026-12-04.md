---
name: finding-composite-indices-2026-12-04
description: Profit-Leak Index + Operational Coherence Score — formula, weights, which real metrics feed each leg, and the honesty caveats on what is and is not a proven correlation
metadata:
  node_type: memory
  type: finding
---

# Composite Indices — Profit-Leak Index + Operational Coherence Score (2026-12-04)

## Why this exists

`memory/vision-and-roadmap.md`'s Workstream E (written 2026-07-21) named two "novel composite
indices" as differentiators and was never built. A 2026-12-04 strategic review
(`memory/strategic-review-2026-12-04.md`, item 4) flagged both as having fallen through the
cracks for ~4.5 months, and explicitly noted Visit Readiness is "a different composite, not a
substitute for these two." This builds both, following Visit Readiness
(`src/engine/visit-readiness.js`) as the working precedent: a **transparent weighted composite**
against real targets, with a **per-store top-driver breakdown**, never a black-box score — and
the vision doc's own rule: *"only build a target/signal when a correlation is established or
industry-proven."* Neither index invents a new metric or a fabricated correlation; both combine
metrics that already exist, already auto-first sourced through `src/engine/metric-source.js`.

Engine: `src/engine/composite-indices.js`. Panel: `src/views/composite-indices.js` (route
`composite-indices`, kind:`test-kitchen` per the standing promotion rule, section:`analytics`).
Tests: `src/__tests__/composite-indices.test.js` (15 tests, known-input → known-output on the
math, not render smoke tests).

## What already existed for each leg (checked before writing any scoring code)

| Index | Leg | Source (metric-source.js key / visit-readiness.js spec) | Auto or manual |
|---|---|---|---|
| Profit-Leak | Waste | `compWaste`/`rawWaste` ← `fobRows` (qsr_fob auto-pulled, FOB Excel manual fallback) vs `DEFAULT_TARGETS.tCompWaste`/`.tRawWaste` | auto-first |
| Profit-Leak | Discount | `discAmt` ← opsCashRows (auto) / ctrlRows (manual) ÷ `netSalesAmt` ← opsCashRows | auto-first |
| Profit-Leak | Cash O/S | `cashOSAmt` ← opsCashRows/glimpseRows/cashRows (auto/emailed) / ctrlRows (manual) ÷ `netSalesAmt` | auto-first |
| Profit-Leak | Overtime | `otDollar` ← opsLaborRows (auto) / ctrlRows / laborRows (manual) ÷ `netSalesAmt` | auto-first |
| Coherence | Speed | visit-readiness.js's `SPEED` spec (oepe/kvst/park/r2p) — reused verbatim | auto-first |
| Coherence | Labor | `laborPct` ← glimpseRows/lifelenzDarDailyRows/ctrlRows/laborRows vs `DEFAULT_TARGETS.tCrewLabor` | auto-first |
| Coherence | Accuracy | visit-readiness.js's `ACCURACY` spec (SMG accuracy B2B + problem % [manual, monthly] + T-Reds after % [auto, daily]) — reused verbatim | mixed (mostly auto) |

No new ingestion anywhere. `SPEED`, `ACCURACY`, and `subScore` were exported from
`visit-readiness.js` (previously module-private) specifically so Operational Coherence reuses the
exact same, already-tested scoring machinery rather than re-deriving it.

## Profit-Leak Index — formula

For each store, over a trailing **90-day window** (`LEAK_WINDOW_DAYS`):

1. **Waste leg** — scored against the store's **own target** via `subScore(ds, WASTE_SPEC, loc,
   cache)`, the identical band-tolerance mechanism `visit-readiness.js`'s `scoreMetric` already
   uses (`dir:'lower'`, `band:0.60` — the SAME tolerance that file already uses for every
   same-shaped waste/loss-prevention %-of-sales metric, reused rather than inventing a second
   convention). `leakPer1000 = (compWaste% + rawWaste%) × 1000` ($ leaked per $1,000 of sales).

2. **Discount / Cash O/S / Overtime legs** — each resolved as a **true Σ$ ÷ Σ$ ratio** over the
   window (`sumRatioLeg`, counting only days where both the numerator and `netSalesAmt` resolve —
   same discipline as `metric-source.js`'s own `metricSumRatio`), **never a mean of daily %s**.
   Cash O/S sums `|cashOSAmt|` per day (`abs: true`) rather than net $ — an over-day and a
   short-day of equal size are two separate control failures that happen to net to zero, not a
   clean drawer; QSRSoft's own Controls reporting treats over/short as a variance, not a signed
   figure, and this mirrors that.

3. **District benchmark** — for the three Σ/Σ legs, the comparison target is `districtDollarBenchmarks`:
   **Σ(every scoped store's numerator) ÷ Σ(every scoped store's denominator)**, across the exact
   same window. This is the dollar-weighted peer figure CLAUDE.md's standing rule requires
   ("dollar-weight aggregates, never average averages") — a high-volume store's real $ ratio
   dominates the benchmark the way it should; a low-volume store's noisy daily % cannot swing it.
   Each leg's score is `bandScoreLower(actual, benchmark, LEAK_BAND=0.60)` — identical tolerance
   shape to the waste leg's `scoreMetric`, just against a dynamically computed target instead of
   a `DEFAULT_TARGETS` field.

4. **Weight** — each leg's weight is **its own measured share of the store's total $ leak this
   window** (`leg.leakPer1000 / Σ all legs' leakPer1000`), computed from the data, never asserted.
   A store with a huge OT problem but trivial waste gets a composite dominated by OT, correctly.
   Falls back to equal weighting only when total measured leak is exactly 0 (nothing to
   apportion — the good case).

5. **Composite** = weighted mean of the 4 leg scores, renormalized over whichever legs actually
   resolved (`coverage` reports how much of the full leg set had data). Bands: `score >= 85` →
   `low-leak`, `>= 70` → `watch`, else `high-leak` — the same 85/70 cut Visit Readiness already
   uses, kept for a consistent "what does this number mean" across the app's composite scores.

**What is NOT a proven correlation here**: the weighting is a computed dollar magnitude, not a
claim that these four specific leaks predict profit loss in some validated sense — they ARE
profit loss, by construction (waste $, discount $, cash variance $, OT $ are all real dollars
spent or lost). No external outcome is being predicted, so there is nothing to validate the way
Visit Readiness validates against real CFV/RGRV scores (`calibrateReadiness`). This index is an
aggregation tool, not a predictive model — stated honestly rather than implying a backtest that
doesn't apply here.

## Operational Coherence Score — formula

For each store:

1. Three areas — **Speed** (visit-readiness.js's `SPEED` spec), **Labor** (`laborPct` vs
   `tCrewLabor`, `band:0.18` — the exact spec `visit-readiness.js`'s `LEADERSHIP[1]` already
   uses), **Accuracy** (visit-readiness.js's `ACCURACY` spec) — each scored via `subScore`.
2. **Equal weighting (1/3 each)** — `COHERENCE_WEIGHTS`. This is the one place this index
   deliberately does NOT mirror Visit Readiness: VR's 35/30/20/15 split comes from PACE's own
   published point allocation (an external, industry standard). No such standard or correlation
   study exists for "how should speed/labor/accuracy weight toward operational coherence," so
   equal weighting is the only defensible default — asserting an uneven split here would be
   exactly the "fabricate a scoring formula out of thin air" the vision doc's rule forbids.
3. **Alignment check** — `spread = max(areaScore) − min(areaScore)`; `aligned = spread <=
   ALIGNMENT_GAP_THRESHOLD (25 points)`. This is reported **separately** from the score, not
   folded in as a penalty — the score itself stays a plain, auditable weighted mean; "is this
   store actually coherent (all three moving together) or just winning on one axis" is a second,
   explicit fact next to it (`coherenceVerdict` names the worst area and says plainly when the
   areas disagree). `null` when fewer than 2 areas have data (alignment can't be judged from one
   number). 25 points is a **reasoned default, not a measured/correlated threshold** — roughly
   two of Visit Readiness's own 15-point band steps apart, wide enough that ordinary day-to-day
   noise between areas doesn't trip it. Flagged here exactly as honestly as
   `visit-readiness.js`'s own `OVERDUE_MULTIPLIER` comment flags its own reasoned-not-measured
   choice — re-measure if real coherence/outcome data ever makes a tighter number possible.
4. **Composite** = weighted mean, renormalized over areas with data. Same 85/70 band cut as
   Profit-Leak Index: `coherent` / `watch` / `incoherent`.

## Honesty summary (what this ships IS and IS NOT)

- **IS**: a transparent, auditable aggregation of real, already-sourced operational $ and %
  metrics, dollar-weighted wherever a true ratio exists, with a full per-store breakdown so the
  owner can check any number by hand.
- **IS NOT**: a validated predictor of an external outcome (unlike Visit Readiness, which is
  calibrated against real graded-visit scores). Nothing here claims "a low Operational Coherence
  Score predicts a bad visit" or "a high Profit-Leak Index score predicts higher profit" in a
  measured sense — that would need the same kind of leak-free backtest Visit Readiness's
  `calibrateReadiness`/`backtestFoodSafetyProxy` run, against a real outcome series, which doesn't
  exist for either of these (there is no ground-truth "coherence" or "profit leak" label to
  backtest against — they ARE the dollars/scores, not a prediction of something else).
- The **weighting schemes** (dollar-share for Profit-Leak, equal-thirds for Coherence) are each
  the least-arbitrary defensible choice available without a correlation study, not a claim that
  either is the objectively "correct" weighting. If the owner ever wants an uneven
  speed/labor/accuracy split, that needs its own correlation work first, same as Visit Readiness's
  own PACE-point-allocation justification.

## Deferred / not built

- **No Scanner/Signals wiring.** The legs are all resolvable through `metric-source.js`, so a
  future `__compositeIndex` derived metric in `signal-registry.js` (to correlate the composite
  SCORE itself against weather/calendar/other signals) is straightforward, but out of scope here
  — the dispatch asked to build the two indices, not extend the Scanner.
- **No cloud persistence of computed scores.** Both are computed live from `ds` on open, same as
  Visit Readiness itself (no new Supabase table) — nothing to persist since the inputs are already
  cloud-first.
- **Panel is `kind:'test-kitchen'`** per CLAUDE.md's standing promotion rule for any new,
  unproven panel — promotion to `kind:'nav'` is a one-field flip once the owner has used it.
