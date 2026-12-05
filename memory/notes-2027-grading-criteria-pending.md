---
name: notes-2027-grading-criteria-pending
description: Owner-flagged 2026-12-05 — PACE grading criteria (EcoSure/RGR/CFV) are changing for 2027. Partial detail captured here; full detail still pending from the owner. Reminder scheduled.
metadata:
  type: finding
---

# 2027 grading-criteria changes — partial detail, more coming (flagged 2026-12-05)

The owner raised this unprompted while replying to the Graded-Visit Predictor decision card
(`dec-graded-visit-predictor-2026-12-04` on The Pass), right after greenlighting Finch's bounded
CFV experiment. Verbatim: *"the criteria for the visits is changing for 2027 as well. I need to
update you on that. Create a reminder for me to do so."*

**This directly affects every PACE-consequence measurement already in this repo** —
`memory/finding-cfv-predictability-ceiling-2026-08-22.md`'s ICC/test-retest numbers,
`src/engine/visit-readiness.js`'s weighted composite, and whatever the CFV logistic regression
experiment (dispatched same day, see decision card above) measures — all of those are fit against
the **current** grading rules. A rule change doesn't just add new data; it can make 2026-and-earlier
history a different population than 2027-forward history for the same instruments.

## What's known so far (his words, not yet elaborated)

- **EcoSure drops to 2 visits/year** (down from whatever the current cadence is — this repo's own
  measurement in `memory/finding-graded-visit-predictor-scoping-2026-12-04.md` found ~50-54/year
  district-wide, i.e. roughly 2/store/year already, so this may be more about visit TYPE than raw
  count — needs clarifying). First visit of the year is **announced**, timing known in the first
  half of the year. Second visit is **unannounced**.
- **RGR and CFV both get a new grading curve.** Partial credit becomes available on most
  questions, scaled to **the store's own trajectory and effort** — not a flat pass/fail or fixed
  point value per question like today.
- Owner's own read: *"That is a good thing!"* — read as a genuine quality-of-measurement
  improvement from his side, not just a compliance change to track.

## What's still missing

Everything else. This is a placeholder for a real update, not a scoping doc — do not treat the
bullets above as the complete 2027 ruleset or start redesigning `visit-readiness.js`'s scoring
curve from this alone. Wait for the owner's fuller explanation (reminder scheduled — see below)
before touching:
- `src/engine/visit-readiness.js`'s `SPEED`/`ACCURACY`/`subScore` weighting
- The CFV/RGR/EcoSure fail-rate and ICC numbers cited throughout `memory/finding-*` files, which
  are measured against the CURRENT grading rules and may not carry forward cleanly into 2027
- Any new CFV logistic-regression work (the just-greenlit experiment) — it trains on
  pre-2027 history under the old rules; worth flagging in that experiment's own writeup that its
  result describes the old grading regime, not whatever 2027 becomes

## Reminder

A scheduled check-in is set to prompt a follow-up conversation with the owner for the full detail
once he's ready to share it (see `send_later`/trigger set alongside this commit). This file exists
so the partial information survives even if the reminder fires into a session that's lost this
conversation's context.
