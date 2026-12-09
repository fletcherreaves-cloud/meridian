# Meridian — Terms of Use

**DRAFT — prepared by Claude Code, [CONFIRM: not yet reviewed by a licensed attorney]. Do not
publish, link publicly, or treat as binding until an attorney has reviewed and revised this
document.** See `legal/README.md` for status and process.

*Last drafted: 2026-12-09. Effective date: [CONFIRM — set when this is actually published/agreed
to by users].*

---

## 1. Who this agreement is between

These Terms of Use ("Terms") are an agreement between **[CONFIRM: Fletcher Reaves, individually —
or the name of an LLC/corporation if Meridian is operated through one]** ("Meridian," "we," "us,"
"our") and each person or business ("Operator," "you") who is granted an account to access the
Meridian software platform (the "Service").

By logging in or using the Service, you agree to these Terms. If you are using the Service on
behalf of a business (a store, a group of stores, an organization), you represent that you have
authority to bind that business, and "you" includes that business.

## 2. What the Service is

Meridian is a restaurant-operations analytics platform. It aggregates data from third-party
operational systems (today: LifeLenz for labor/scheduling, QSRSoft for sales/food-cost/service
reporting including its Native MCP Server, Guest Voice — SMG today, migrating to Qualtrics in
December 2026 — for customer satisfaction, PEAK and Propel for graded-visit/food-safety audit
data) plus data you upload manually, into dashboards, reports, forecasts, and an AI assistant
("SAGE") built on a third-party large language model (Anthropic's Claude).

## 3. Your account and data

- **Your operational data is yours.** Sales, labor, food-cost, customer-satisfaction, and other
  business data you or your connected systems provide into the Service remains your data. We
  process it to provide the Service to you; we do not sell it, and we do not use it to train
  third-party AI models or share it with other Operators.
- **Row-level isolation.** If more than one Operator ever uses Meridian under separate accounts,
  each Operator's data is isolated at the database level — one Operator cannot query, view, or
  access another Operator's data through any account, role, or feature of the Service.
- **Data on termination.** [CONFIRM/DEFAULT: If your access to the Service ends for any reason, we
  will, upon your written request made within 30 days of termination, export your operational data
  to you in a reasonable format, or delete it, within 30 days of that request — except to the
  extent we are required to retain it by law. If no request is made within that window, we may
  delete the data at our discretion.] *(This is a default we are proposing, not something already
  built as a self-serve feature — see `memory/project-multitenant-onboarding.md` for the current
  state of export/deletion tooling. Confirm this is the policy you want before it goes live; if you
  want a different retention/export window, that changes this clause and may require building the
  tooling to actually honor it.)*
- **Employee data.** Some data processed by the Service is about your employees, not about you —
  names, schedules, pay information, performance reviews, and similar records pulled from your
  connected systems or uploaded by you. See the Privacy Policy for how that data is handled. You
  are responsible for having the legal right to share your employees' data with us for this
  purpose (for example, through your own employment agreements or policies).

## 4. SAGE and other AI/forecasting features are advisory, not guarantees

SAGE is powered by a third-party large-language-model API. Like any AI system, it can be
incorrect, incomplete, or misleading. **Nothing SAGE says, and no forecast, recommendation, score,
or flagged exception anywhere in the Service (including Smart Targets, Visit Readiness, the
Scanner, and similar features), is a guarantee of any outcome.** You are responsible for verifying
anything you rely on for a real business decision. The Service already displays this disclaimer
next to SAGE's own interface; this section makes it a term of the agreement as well, not only an
in-product notice.

## 5. No warranty; limitation of liability

The Service is provided **"as is" and "as available,"** without warranties of any kind, express or
implied, including warranties of merchantability, fitness for a particular purpose, or
non-infringement. We do not guarantee the Service will be uninterrupted, error-free, or available
at any particular time — Meridian is built and maintained by a single developer without a formal
support SLA.

**To the maximum extent permitted by law**, Meridian's total liability to you for any claim
arising out of or relating to the Service will not exceed [CONFIRM: a dollar figure, e.g. the fees
you paid for the Service in the 12 months before the claim arose, or $0/none if the Service is
provided to you at no charge]. Meridian is not liable for indirect, incidental, special,
consequential, or punitive damages, including lost profits, arising from your use of the Service.

## 6. Confidentiality between Operators

If the Service is ever used by more than one Operator, each Operator's operational data,
pricing, labor models, and forecasting methodology outputs are kept confidential from every other
Operator by the technical isolation described in Section 3, and we will not intentionally disclose
one Operator's data to another. We may still discuss aggregate, de-identified patterns across
Operators internally for the purpose of improving the Service.

## 7. Intellectual property

The Service — its source code, user interface, forecasting methodology (including the Smart
Targets model family, the PACE/EcoSure visit-readiness weighting, the Scanner's correlation
engine, and similar proprietary logic), and all related intellectual property — is owned by
Meridian. These Terms give you a limited, non-exclusive, non-transferable license to use the
Service for your own business operations. Nothing in these Terms transfers any ownership of the
Service, its code, or its methodology to you, and you may not reverse-engineer, copy, or
redistribute the Service or its underlying methodology.

## 8. Third-party services

The Service relies on third-party providers to operate, including (as of this draft): Supabase
(database and authentication), Vercel (hosting), Anthropic (the Claude API powering SAGE),
Resend (transactional email), and the data-source vendors named in Section 2. Your use of the
Service is also subject to the terms and policies of those third parties where applicable. We are
not responsible for outages, errors, or data issues originating at a third-party provider, though
we will make reasonable efforts to work around them.

## 9. Termination

We may suspend or terminate your access to the Service at any time, with or without cause,
including if we reasonably believe you have violated these Terms or misused the Service. You may
stop using the Service at any time.

## 10. Changes to these Terms

We may update these Terms from time to time. [CONFIRM: notice method/process for changes — e.g.,
posted in-app with the effective date, or emailed to account holders.] Continued use of the
Service after a change takes effect means you accept the updated Terms.

## 11. Governing law

[CONFIRM: state law to govern this agreement — likely Florida or Oklahoma given where the
business operates; an attorney should confirm which, and whether both states' employment-data
rules need separate treatment given stores in both.]

## 12. Contact

Questions about these Terms: [CONFIRM: a real contact email/address].
