# Legal documents — bl-8

**Status: first drafts, not reviewed by an attorney. Do not treat anything in this folder as
binding, final, or legal advice.** These were written by Claude Code to close the "genuinely
unstarted" gap `memory/plan-legal-ip-protection-2026-11-04.md` flagged — that file's own §6
explicitly declined to draft this text, reserving it for "real legal work for a real lawyer once
this is concrete." The owner asked to get bl-8 started directly, so this folder is that start:
real, specific drafts grounded in Meridian's actual architecture (not generic SaaS boilerplate),
meant to make a real attorney's first pass faster and cheaper — not to replace one.

**Before any of this is published, linked publicly, or relied on:**
1. Have a licensed attorney (ideally one who handles SaaS/tech and, separately, someone who knows
   Florida/Oklahoma employment-data handling, since these documents touch both the software
   relationship and employee PII) review and revise all three documents below.
2. Fill in the bracketed `[CONFIRM: ...]` placeholders — mostly entity/structure questions only
   Fletcher can answer (sole proprietor vs. an LLC, the real contact address, etc.).
3. Decide the one real open policy question §2.1 of the legal-IP plan flagged and these documents
   default on (see TERMS_OF_USE.md's Data on Termination clause) — confirm or change the default.

## What's here

| File | What it is |
|---|---|
| `TERMS_OF_USE.md` | Draft Terms of Use — the agreement an account holder (an operator, a GM, anyone who logs in) is bound by. |
| `PRIVACY_POLICY.md` | Draft Privacy Policy — what data Meridian collects/processes, about account holders AND the employees whose data flows through the app, and why. |
| `DATA_PROCESSING_ADDENDUM.md` | Draft DPA — only needed once a second, separate operator/business becomes a real customer (not needed for the current single-organization rollout). Defines Meridian as processor, that operator as controller, for their own employees' data. |
| `COPYRIGHT_REGISTRATION.md` | Not a legal document — a step-by-step guide for Fletcher to actually file a U.S. Copyright Office registration for the Meridian source code himself (this requires a human filer, payment, and a real legal signature, so Claude can't submit it, only prepare everything up to that point). |

## Why these four, and nothing more yet

Scoped to exactly what bl-8 named: "No Terms of Use, Privacy Policy, or copyright registration
before wider deployment." The DPA is bundled in because it's the natural fourth document named by
the same legal-IP plan (§2.1, §5) and costs nothing to have ready — it does not need to be signed
or published anywhere until a real second-operator relationship exists. Not touching the
account-model question (§3 of the legal-IP plan — whether a second operator ever gets their own
tenant-scoped admin role) — that's a product-shape decision for Fletcher, not a legal-document gap.
