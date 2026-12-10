# Legal documents — bl-8

These were written by Claude Code to close the "genuinely unstarted" gap
`memory/plan-legal-ip-protection-2026-11-04.md` flagged — that file's own §6 explicitly declined
to draft this text, reserving it for "real legal work for a real lawyer once this is concrete."
The owner asked to get bl-8 started directly, so this folder is that start: real, specific drafts
grounded in Meridian's actual architecture (not generic SaaS boilerplate).

**Owner decision, 2026-12-10: `TERMS_OF_USE.md` and `PRIVACY_POLICY.md` are live and binding, not
drafts** — the owner reviewed them, approved the content, and had the "not yet attorney-reviewed /
do not treat as binding" banner removed from both documents themselves so they read (and are
treated) as real, in-effect terms, not a disclaimer-laden draft. That instruction does not change
the underlying fact that no licensed attorney has reviewed this text — it is a deliberate owner
risk call, not a claim that attorney review happened. `DATA_PROCESSING_ADDENDUM.md` and
`COPYRIGHT_REGISTRATION.md` were **not** part of that decision and are still first drafts; keep
their own "do not sign/send/rely on until reviewed" language intact unless the owner says
otherwise for those specifically.

**Still open, regardless of the above:**
1. Fill in the bracketed `[CONFIRM: ...]` placeholders inside the documents themselves — mostly
   entity/structure questions only Fletcher can answer (sole proprietor vs. an LLC, the real
   contact address, etc.). These are facts, not legal-review hedging, and weren't touched by the
   2026-12-10 decision above.
2. Decide the one real open policy question §2.1 of the legal-IP plan flagged and these documents
   default on (see TERMS_OF_USE.md's Data on Termination clause) — confirm or change the default.
3. An attorney review is still worth getting at some point, even for documents already being
   presented to users as binding — this just means that review, if it happens, would be of a live
   document rather than a pre-publication draft.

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
