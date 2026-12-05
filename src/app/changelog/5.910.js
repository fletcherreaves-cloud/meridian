// @ts-nocheck
export default {version:'5.910', date:'2026-12-05', changes:[
  'Bounded CFV-only logistic-regression experiment -- the one specific next step ' +
  '`memory/finding-graded-visit-predictor-scoping-2026-12-04.md` (§3/§4) recommended and the ' +
  'owner explicitly greenlit ("1, sounds intriguing and I agree with Finch!") after that ' +
  'scoping investigation found the full "learned Graded-Visit Predictor" vision-doc item not ' +
  'worth building. This is the one bounded experiment, not the vision-doc system: no new ' +
  'panel, no new table, no production code path reads its output.',
  'New standalone script `scripts/cfv-logistic-experiment.mjs` (not wired into any workflow): ' +
  'pulls the live 229 real CFV visits from `graded_visits`, builds the exact same leak-free, ' +
  '"as-of-visit-date" SPEED/ACCURACY/QUALITY/LEADERSHIP sub-scores Visit Readiness already ' +
  'computes -- via the real `subScore()` export, not a re-derived feature set -- fits a plain ' +
  'logistic regression on a TEMPORAL train (2023-2025, n=170) / test (2026, n=59) split, and ' +
  'reports it directly against a freshly re-measured CFV ceiling.',
  'Re-measured the CFV predictability ceiling on the current 229-visit set (prior measurement ' +
  'was on 217, 2026-08-22): ICC=0.087, ceiling (sqrt ICC) ~0.295 -- essentially unchanged from ' +
  'before, but the permutation p-value tightened from 0.092 (not significant) to ~0.013 ' +
  '(significant) with the 12 additional visits.',
  'Result: the logistic regression does NOT beat the shipped fixed-weight composite on the ' +
  '2026 holdout (AUC 0.64 vs 0.75, Spearman 0.18 vs 0.38 against actual CFV score -- though ' +
  'both 95% CIs are wide at this n and overlap each other and the ceiling itself). Confirms the ' +
  'scoping finding\'s own prediction: the hand-tuned composite is already close enough to the ' +
  'ceiling that 170 rows of CFV history give a learned model little room to improve on it.',
  'Exported `QUALITY`/`LEADERSHIP` from `src/engine/visit-readiness.js` (SPEED/ACCURACY were ' +
  'already exported for composite-indices.js, v5.907) so the experiment reuses the real spec ' +
  'arrays through the real scoring engine rather than re-deriving a parallel feature set. No ' +
  'other production code changed.',
  '2027 caveat, stated explicitly in the script and the write-up: this trains and tests on ' +
  'CURRENT, pre-2027 flat pass/fail CFV grading only. McDonald\'s partial-credit grading curve ' +
  '(effective 2027, full detail still pending from the owner) is not reflected here in any way ' +
  'and this result predicts nothing about it.',
  'Full numbers, methodology, and honest verdict: `memory/finding-cfv-experiment-result-2026-12-05.md`.',
]};
