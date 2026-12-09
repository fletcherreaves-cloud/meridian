# Meridian — Data Processing Addendum (DPA)

**DRAFT — prepared by Claude Code, [CONFIRM: not yet reviewed by a licensed attorney]. Do not
sign, send, or rely on this document until an attorney has reviewed and revised it.** See
`legal/README.md` for status.

**When this document applies:** only once a second, legally separate business ("Operator")
becomes a customer of the Service with its own employees' data flowing through Meridian. It is
**not needed** for the current rollout within the owner's own operation (Ryan/Gary/Zükarr/Molly
and their stores), since that is one organization's own data, not a second business's. Per
`memory/project-multitenant-onboarding.md`, the technical plumbing for a true second tenant
(per-tenant pull-script credentials, a signup org-picker, tested SAGE/edge-function behavior under
a second tenant) is not built yet either — so this document is prepared ahead of need, not because
a second Operator relationship is imminent.

---

This Data Processing Addendum ("DPA") supplements the Terms of Use between Meridian
("Processor") and the Operator identified in the applicable account agreement ("Controller"), and
governs Meridian's processing of personal data about Controller's employees in the course of
providing the Service.

## 1. Roles

Controller is the data controller for personal data about its own employees (schedules, pay,
performance, contact information, and similar, per the Privacy Policy). Meridian is the data
processor, processing that data only to provide the Service, and only on Controller's documented
instructions (which include Controller's configuration choices within the Service itself, such as
which data sources are connected and which roles can see what).

## 2. Scope of processing

The categories of data, the processing purposes, and the sub-processors involved are those
described in the Privacy Policy (`legal/PRIVACY_POLICY.md`), which is incorporated here by
reference. Meridian will not process Controller's employee data for any purpose other than
providing the Service to Controller, including not using it to train third-party AI models beyond
the ordinary operation of SAGE's underlying API calls (see Privacy Policy §2), and not disclosing
it to any other Operator.

## 3. Confidentiality and security

Meridian will keep Controller's data confidential and apply the security measures described in
Privacy Policy §4, including tenant-level row isolation independently verified against the live
database. Meridian will notify Controller without undue delay — [CONFIRM: a specific SLA, e.g.
within 72 hours of becoming aware] — of any confirmed unauthorized access to Controller's data.

## 4. Sub-processors

Meridian uses the sub-processors listed in Privacy Policy §3 (Supabase, Vercel, Anthropic, Resend,
and the data-source vendors Controller connects). Meridian will provide Controller [CONFIRM:
advance notice period, e.g. 30 days] before adding a new sub-processor that would process
Controller's employee data, and Controller may object on reasonable grounds.

## 5. Sub-tenant isolation

Controller's data is technically isolated from every other Operator's data at the database level.
Meridian does not grant any other Operator, or any of their users, access to Controller's data
through any account, role, or feature of the Service.

## 6. Data subject requests

If one of Controller's employees contacts Meridian directly about their own data, Meridian will
refer that request to Controller rather than respond directly, since Controller is the controller
of that data and the one with the direct employment relationship — consistent with Privacy Policy
§6.

## 7. Return or deletion on termination

On termination of Controller's account, Meridian will handle Controller's data per Terms of Use
§3 ("Data on termination"). [CONFIRM: whether this DPA should specify a different, more formal
export format or timeline than the general Terms of Use clause, given this is a B2B contractual
relationship rather than the default consumer-facing term.]

## 8. Audit rights

[CONFIRM: whether Controller should have a contractual right to request evidence of the security
measures in §3 (e.g., a summary of the RLS policy configuration) on reasonable notice, rather than
a full on-site audit right, given Meridian's single-developer operating model.]

## 9. Liability

This DPA does not expand either party's liability beyond what is stated in the Terms of Use §5,
except as required by applicable data-protection law. [CONFIRM: whether any applicable
state law (e.g., a state employee-data-privacy statute) imposes obligations beyond what's drafted
here — this is exactly the kind of question that needs a real attorney's review, not an AI's.]
