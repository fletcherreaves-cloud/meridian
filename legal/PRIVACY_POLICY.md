# Meridian — Privacy Policy

**DRAFT — prepared by Claude Code, [CONFIRM: not yet reviewed by a licensed attorney]. Do not
publish, link publicly, or treat as binding until an attorney has reviewed and revised this
document.** See `legal/README.md` for status and process.

*Last drafted: 2026-12-09. Effective date: [CONFIRM].*

This Privacy Policy explains what information Meridian collects, how it's used, and how it's
protected. It covers two different groups of people, and says so explicitly because they are not
the same:

- **Account holders** — people who log into Meridian (owners, operators, district/area leadership,
  GMs, and similar roles).
- **Employees** — people whose operational data (schedules, pay, performance records, and similar)
  flows through Meridian because their employer uses it, but who do not themselves have a Meridian
  account or log in.

## 1. What we collect

**About account holders:** name, email address, and login activity (via Supabase's magic-link
authentication — Meridian does not store passwords). Role and store/district assignment, used to
control what you can see in the app.

**About employees, pulled automatically from your connected systems or uploaded by you:**
- Scheduling and labor data (LifeLenz): shift schedules, hours worked, labor cost.
- Sales, cost, and service-time data (QSRSoft, including its Native MCP Server): store-level
  operational metrics. This category is about store performance, not individuals, except where a
  report is explicitly role-level (e.g., who worked a shift, not named).
- Guest/customer feedback (Guest Voice — SMG today, migrating to Qualtrics in December 2026):
  customer satisfaction scores and comments. This is about customers, not employees, but is
  included here because it is personal information about a third party (the customer) that we
  process on your behalf.
- Graded-visit and food-safety audit data (PEAK, Propel/EcoSure).
- Pay-rate history, job-title changes, and limited employee contact information (email and cell
  phone number only — added to the data we pull 2026-12-05 for Time Off notifications; we do
  **not** collect or store Social Security numbers, dates of birth, home addresses, national
  origin, gender, marital status, or emergency-contact information, even where the source system
  (LifeLenz's employee roster) offers them — those fields are deliberately excluded by an explicit
  field allow-list, not filtered after the fact.
- Performance review content and disciplinary/coaching notes, where your organization uses
  Meridian's Management/coaching features.
- Time Off requests, balances, and approval history, for organizations using that feature.

**We do not collect:** Social Security numbers, dates of birth, home addresses, or any of the
other excluded fields listed above, under any circumstance, even when a connected system offers
to provide them.

## 2. How we use this information

To provide the Service: dashboards, reports, forecasting, coaching tools, Time Off management,
and SAGE (our AI assistant). To maintain and improve the Service, including diagnosing bugs and
measuring whether a feature is actually used. **We do not sell personal information, use it for
advertising, or share it with other Operators using the Service** (see the Terms of Use's
confidentiality section for the technical isolation that enforces this).

**SAGE and AI processing.** SAGE is built on Anthropic's Claude API. When you ask SAGE a question,
relevant data (scoped to what your role is already allowed to see) may be sent to Anthropic's API
to generate an answer. Anthropic does not use data sent through its API to train its models, per
Anthropic's own API terms as of this draft [CONFIRM: re-verify this claim against Anthropic's
current commercial terms before publishing, since vendor terms can change].

## 3. Who we share information with (sub-processors)

Operating the Service requires sharing data with: **Supabase** (database hosting and
authentication), **Vercel** (application hosting), **Anthropic** (the Claude API, for SAGE),
**Resend** (sending transactional emails like sign-in links and notifications), and the
data-source vendors you connect (**LifeLenz**, **QSRSoft**, **Guest Voice/SMG/Qualtrics**,
**PEAK**, **Propel**). Each of these receives only the data necessary to perform their function.
We do not share data with any other third party except as required by law.

## 4. Security

- Each Operator's data is isolated from every other Operator's at the database level
  (row-level security keyed to a tenant identifier), independently verified against the live
  database, not just assumed from the code.
- Access within an Operator's own account is further restricted by role — for example, pay-rate
  data is visible only to Owner/Admin/DO-level roles, not every logged-in user.
- Authentication is passwordless (magic-link email), so there are no passwords to be stolen or
  reused from another breach.
- Database backups run daily with roughly a week of rolling retention. [CONFIRM: point-in-time
  recovery is not currently enabled — confirm current status before publishing, since this affects
  what "security incident" recovery actually looks like.]

No system is perfectly secure, and we cannot guarantee against every possible breach, but these
are the concrete measures in place today, not aspirational ones.

## 5. Data retention and deletion

We retain operational and employee data for as long as your organization's account is active, plus
a reasonable period after termination as described in the Terms of Use. [CONFIRM: there is
currently no self-serve "delete my data" button for an individual employee's records — if an
employee asks their employer to have their data removed, that request should go through the
employer (the account holder), who can ask us to remove specific records; confirm this is the
intended process before publishing.]

## 6. Your rights

If you are an employee whose data is processed by Meridian on your employer's behalf, your primary
point of contact for questions about your data is your employer, since they control what data is
shared with us and for what purpose (we process it on their instructions, as described in the Data
Processing Addendum for organizations where that document applies). If you are an account holder,
you may ask us directly about what data we hold about you by contacting us at the address below.

## 7. Children's privacy

The Service is a business tool for restaurant operators and is not directed at children. Where
employee data includes workers under 18 (a real, expected case in restaurant staffing), we collect
only the operational fields described in Section 1 (schedule, hours, pay, performance) — never the
excluded PII categories — regardless of the employee's age.

## 8. Changes to this policy

[CONFIRM: notice process for changes, same as the Terms of Use.]

## 9. Contact

Questions about this Privacy Policy, or a request related to your personal information:
[CONFIRM: a real contact email/address].
