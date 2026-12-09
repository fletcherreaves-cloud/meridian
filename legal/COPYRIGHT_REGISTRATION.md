# Registering copyright for the Meridian source code

**Not a legal document — a step-by-step guide.** Copyright registration is a real filing with the
U.S. Copyright Office that requires a human filer, a real legal name, a payment method, and a
legal signature under penalty of perjury. Claude cannot file this — this document prepares
everything up to the point where Fletcher submits it himself.

**Why bother, given the code is already protected by copyright the moment it's written?** That's
true — registration isn't what CREATES the copyright. But in the U.S., you generally cannot sue
for infringement at all until the work is registered, and registering **before** an infringement
happens (rather than after) unlocks statutory damages and attorney's fees without having to prove
actual financial loss. For a one-person-built, business-critical codebase with real competitive
value (per `memory/plan-legal-ip-protection-2026-11-04.md`'s §1, the forecasting methodology
specifically), registering now rather than after a dispute already exists is the entire value of
doing this early.

## 1. Decide who the claimant is — do this before anything else

The "claimant" on the application is whoever legally owns the work. **[CONFIRM before filing:]**
- If Meridian was built and is owned by Fletcher Reaves personally (no LLC/corporation), the
  claimant is **Fletcher Reaves, individually**.
- If there is a business entity (an LLC, a corporation) that owns the franchise operations and/or
  this software, the claimant may need to be that entity instead, depending on how the code was
  actually created (e.g., work-for-hire arrangements, or whether the entity commissioned it).

This single decision changes several fields on the application below. If there's any ambiguity,
this is the one part of this whole process worth a 15-minute conversation with a lawyer before
filing, since getting the claimant wrong can complicate a later infringement claim.

## 2. What's being registered

A specific, fixed snapshot of the source code — not "the app" as an abstract, ever-changing thing.
Each major version could theoretically get its own registration, but the Copyright Office doesn't
require that; most software owners register periodically (e.g., once, covering the current state,
then again after a substantial rewrite) rather than per release. **Recommendation for this first
filing:** register the current `main` branch as of a specific commit, described as something like
"Meridian v6.0xx Source Code" (use whatever version is current when you actually file).

## 3. Prepare the deposit copy

The Copyright Office requires a "deposit" — a copy of the actual code — but for unpublished or
source-code-sensitive software, you do **not** have to submit the entire codebase or expose trade
secrets:

- **Standard option:** the first 25 and last 25 pages of source code (continuous, from a single
  representative file or concatenated), as a single PDF, OR the entire source if it's under 50
  pages total.
- **Trade-secret option (recommended here, given §1 of the legal-IP plan specifically flags the
  forecasting methodology as the real competitive asset):** the Copyright Office allows redacting
  portions of the deposited code to protect trade secrets, as long as the redacted version still
  shows at least 10% of the total number of pages and includes the first and last 25 pages
  unredacted, with blacked-out (not removed/missing) sections clearly marked as redacted.

**What I can prepare for this step, if asked:** a PDF export of a representative slice of the
codebase (e.g., `src/engine/forecast.js` plus the entry point and a few other files) formatted for
this deposit, with the genuinely sensitive methodology files you choose redacted rather than
included in full. I have not generated this file yet — say the word and I will, once you've
decided the claimant question in Step 1 and which specific files you want redacted vs. shown.

## 4. File the application

1. Go to the U.S. Copyright Office's electronic registration system: **https://eco.copyright.gov**
   (create an account if you don't have one).
2. Start a **new claim**.
3. **Type of work:** Literary Work (this is the correct category for computer source code —
   software is registered as a "literary work," not as "Visual Arts" or anything else, which
   surprises people the first time).
4. **Title:** "Meridian v6.0xx Source Code" (use the real version at time of filing).
5. **Year of completion / publication status:** mark as **unpublished** unless the code has
   actually been distributed/sold/publicly released (a private, internally-used business app is
   almost always "unpublished" in copyright terms, even though it's "live" in production — being
   deployed to Vercel for your own private use is not "publication" in the copyright sense).
6. **Author:** Fletcher Reaves (or the confirmed entity from Step 1).
7. **Claimant:** same as author, unless there's a transfer-of-rights situation (e.g., the code was
   written under an employment agreement that assigns rights to a business entity — this is the
   Step 1 question again).
8. **Rights and permissions contact:** whoever should field future licensing/infringement
   inquiries — likely Fletcher.
9. Upload the deposit copy (PDF) prepared in Step 3.
10. **Fee:** $65 for a standard single-work electronic application with one author/claimant (as of
    this draft — verify the current fee on the Copyright Office site, fees do change). Pay by
    card or the Copyright Office's deposit-account system.
11. Submit. Processing currently takes several months; the registration is effective as of the
    filing date, not the date it's finally approved, so there's no benefit to waiting once you've
    decided to do this.

## 5. After filing

Keep the confirmation/certificate once it arrives. If the codebase changes substantially later
(a true rewrite, not incremental feature work), consider a follow-up registration for the new
version — there's no fixed rule for how often, and this is a judgment call, not a requirement.
