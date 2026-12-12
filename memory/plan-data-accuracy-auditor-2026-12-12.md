# Data Accuracy Auditor — mandate and standing rules (2026-12-12)

## Why this exists

The GM Monthly Recap shipped (task #181) with auto-sourced metrics that looked
right — documented fallback priority, passing tests, careful comments — and
were still wrong when the owner reconciled them against the real Operations
Report upload for store 10034 (Bonifay), November 2026. Labor %, OEPE, KVS and
Cash +/- all came out different from the real numbers.

**What actually went wrong, precisely:** `metric-source.js`'s general rule
("prefer the auto-pulled cloud stream over a manual upload") got applied to a
report where the REAL authoritative source is the manual Operations Report
upload. That is a sourcing-assignment error — fully mechanical, fully
traceable, nothing mystical about it. The owner's own correction, verbatim:
*"the data is the data. you are pulling it or i am manually uploading it. I
am not doing hand math, just reading the report, same as you should be able
to and same as an auditor should be able to do."* He is right. Ground truth
is never locked in someone's head — it is sitting in a real report, upload,
or portal, same as what a human reads. The failure mode was never "truth is
unknowable," it was "the wrong source got assumed as authoritative without
anyone checking."

This sharpens, rather than weakens, the case for a standing accuracy
function: if the job is "confirm each report's DECLARED source against the
real data, correctly, every time," that is exactly the kind of disciplined,
repeatable, scalable task a dedicated process should nail every time, no
human math required.

## The one real limit — and it is narrow

**Deciding WHICH source is authoritative for a given report/line-item is a
business-process fact only the owner knows, and it has to be declared once,
explicitly, per report.** It is never inferred from "that's the general
pattern elsewhere in the app," because the general pattern (auto-first) was
exactly what produced this bug. Once declared, checking it is 100%
mechanical and carries no excuse for getting it wrong.

This splits the work into two phases with very different authority levels:

- **Phase 1 — sourcing decision. Owner-only, every time, no exceptions.**
  Which real table/column/report is ground truth for this specific
  report's specific line item. Never assumed, never pattern-matched, never
  silently inferred by an agent, however confident the pattern looks.
- **Phase 2 — verification against a declared source. Fully mechanical,
  runs unsupervised.** Given a Phase-1 declaration, pull the real row(s) for
  the exact store/date/range being checked and compare. A fix here is
  auto-appliable ONLY when it is unambiguously mechanical (wrong column
  name, an off-by-one date boundary, missing zero-padding, a sign error) —
  anything that touches which table/column/formula is authoritative
  collapses back to Phase 1 and stops to ask. No exceptions for "it's
  probably fine" — that exact instinct is what nearly shipped a second
  wrong number chasing a cloud-stream averaging theory before the owner's
  correction landed.

## Standing rules

1. **Never assume the general auto-first convention applies to a specific
   report without a Phase-1 check — and never assume "auto-first" describes
   current reality at all without measuring it.** Checked live, 2026-12-12,
   60-day window, all stores: `daily_glimpse_daily` (auto/emailed) covers
   ~98% of possible store-days and is current; `qsr_daily_activity_rollup`
   (the DAR, FIRST priority in several chains including `sales`) has been
   `paused:true` (QSRSoft compliance pause, stream-freshness.js) and stale
   since Nov 17 — three-plus weeks; `ops_rows`/`ctrl_rows` (manual uploads)
   are running at essentially the SAME coverage as the auto-emailed stream,
   not as a rarely-used fallback. The pause itself was known and deliberate;
   its ripple effect — which source actually wins, metric by metric, across
   the whole app, for three-plus weeks — was never re-audited after the
   pause took effect. That gap is exactly this auditor's job: a declared
   priority order is a design intent, not a description of what is
   currently resolving. Every report/panel gets its own explicit,
   written-down authoritative-source declaration — a real table + column +
   date range — confirmed by the owner, not inferred by pattern-matching to
   how other panels work, and not assumed to still hold just because a
   pull was paused for a documented reason.
2. **A sourcing decision is permanently Tier C (owner-only).** Never
   automated, never inferred, never treated as "obviously correct because
   it's the general pattern." This is the single most important rule here.
3. **Every declared source gets a durable, checked-in record** — not just a
   code comment. Comments drift and rot (this repo's own CLAUDE.md has a
   documented history of stale claims costing real engineer time — see the
   "cite anchors, not line numbers" and "a rule that describes code which no
   longer exists costs more than no rule" standing rules). The record is a
   structured ledger entry: `{report, lineItem, authoritativeTable,
   authoritativeColumn, declaredBy, declaredDate, lastVerifiedDate,
   lastVerifiedAgainst}`.
4. **Verification re-reads the ACTUAL declared source fresh, every time.**
   Never trust a cached prior verification, a code comment claiming
   equivalence, or a sibling panel's resolution. Pull the real row(s) for
   the specific store/date/range being checked, every time.
5. **State the credential and the exact query used for every verification**
   — same standing rule this repo already applies to live-data claims
   (dispatch #89, CLAUDE.md), extended to apply to every accuracy check by
   default, without being asked.
6. **No metric ships, or stays shipped, without a current ledger entry.** A
   metric with no entry, or one older than its own freshness threshold
   (re-verify whenever the underlying pull script/schema changes, plus a
   floor cadence — quarterly to start, tighten if a metric proves fragile),
   is flagged "Unverified" where it's shown, not silently assumed fine.
7. **When two reports disagree on the same real-world number, that
   disagreement outranks either report "looking right" in isolation.** This
   reuses CLAUDE.md's existing standing rule ("when two panels disagree on
   one number, diff the two computations before debugging either") — not a
   new concept, just extended to this auditor's own job.
8. **Report every finding, confirmed or not.** "Checked, nothing wrong
   found" is a valid, reportable, loggable outcome — silence is
   indistinguishable from "never checked," which is the exact gap this
   whole effort exists to close.
9. **Re-verification runs on a real schedule, not just opportunistically**
   when someone happens to notice a wrong number — that's what just
   happened with the Monthly Recap, and it cost real engineer time chasing
   the wrong theory before the real answer surfaced.
10. **Root-cause only, never guess-to-match.** If a reconciliation fails,
    find out why against the real declared source; never adjust a formula
    or constant until the number happens to match the target — that's
    curve-fitting a report, not fixing it, and it's exactly the trap a
    silently-"reconciling" auditor could fall into.

## Who runs it

Widen **Marlowe**'s existing mandate (Night Audit station — "re-measures a
proposed design against live production instrumentation... the right
dispatch when a claimed fix or claimed behavior needs independent
verification rather than a second opinion") to cover this as a standing,
recurring duty across every report-facing auto-sourced metric, not only new
detection/insight systems. Marlowe's existing DNA (measure against real
production data, report what it actually shows) is already the right shape
for Phase 2 above — it just needs a wider beat and the ledger to check
against.

## What to build, roughly in order

1. **The ledger.** Start as a simple, checked-in structured file (v1 —
   lowest overhead, easiest for the owner to review/amend directly) rather
   than a new Supabase table; promote to a real table later only if it
   earns the complexity, matching this project's own "ship the simple thing
   first" convention.
2. **A visible "Verified"/"Unverified" badge** on report-facing numbers,
   showing last-verified date and what it was checked against. Start on the
   GM Monthly Recap panel (freshest example, already mid-fix) once that
   work lands, then widen.
3. **A recurring check-in for Marlowe** against the ledger's freshness
   thresholds — flag anything stale or never verified, surface findings,
   never silently "fix" a sourcing question.
4. **A release-bar checklist line**: no new auto-sourced metric ships
   without at least one real, named Phase-1 declaration and a first Phase-2
   verification entry — same rigor `metric-chains.test.js` already applies
   to "does this field exist," extended to "does this value match a real,
   declared source."

## Status

Scoped and ruled 2026-12-12, in the same conversation that found the Monthly
Recap discrepancies. Nothing built yet beyond this document — the GM Monthly
Recap numeric fixes themselves are a separate, already-in-flight fix (not
part of this ledger/auditor build). Next real step, per the owner's own
sequencing: ship the Verified/Unverified badge on GM Monthly Recap first,
once its current fix lands.
